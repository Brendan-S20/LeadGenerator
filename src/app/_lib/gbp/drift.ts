import { randomUUID } from "node:crypto";
import type { Fingerprint, ProfileChange, RestoreOptions } from "@/lib/providers/gbp";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { GbpProvider } from "@/lib/providers/types";
import type { TierId } from "@/lib/billing/tier-caps";
import type { GbpConnection, GbpStore } from "./store";
import { previewProfileSync, REVIEW_CACHE_DAYS, type ProfileSyncPreview, type SyncDeps } from "./sync";
import { gbpPlanAllows } from "./plan";
import { gbpAnyOn, gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Drift check (issue #64, slice 64-B). READ-ONLY.
 *
 * For a Growth or Command tenant with a live connection and a live `profile_info`
 * grant, it reads the profile and compares it with the confirmed facts using
 * `planProfileSync`, then opens one owner-approval item when they differ. It
 * never calls `updateInfo`, never logs to `action_log` (that table records
 * writes, and its `notified_at` is watched by the 36-hour alert), and sends no
 * email: the 48-hour notice is still `draft_pending_compliance`.
 *
 * A value changed on Google since we last wrote it is put to the owner as
 * "restore our confirmed value": the `profile_info` consent promises to ask
 * before changing it back, and Growth and Command both give that consent. A
 * Growth item holds only those restores; a Command item holds every
 * difference. A dismissed difference is not asked about again until Google's
 * value for that field moves. A value that goes back to ours and then to the
 * dismissed one, with no item in between, stays dismissed. A changed confirmed
 * fact is a new difference and raises a new question.
 *
 * The item carries `planId`, a sha256 of the plan's patch and each `seen`, so an approval
 * names one exact plan: it is 64-A's `planIdOf`, from `previewProfileSync`,
 * so `syncProfile` accepts an approved item's id as `approvedPlanId`.
 * A plan the owner dismissed is not opened again while it is the location's
 * newest item; a different plan is.
 * An item holds our values and `seen`, a keyed hash of what Google showed.
 * That hash is derived from Google's value, so it is Content (INV-6): items are
 * deleted once older than 29 days (nightly gbp-purge), when the location is
 * disconnected and when `profile_info` is turned off. A dismissal therefore
 * lasts only as long as its item. With no key for the hash (`seen-key.ts`) no
 * item is opened.
 *
 * Nothing runs while `GBP_ENABLED` is false: it answers `disabled` before it
 * reads a store, a token or Google.
 */

export type DriftPreview = ProfileSyncPreview;

export type DriftDeps = SyncDeps;

// ------------------------------------------------------------ approval items

export type DriftItemState = "open" | "approved" | "dismissed" | "superseded";

/** One thing for the owner to approve. Our values and the keyed `seen` (INV-6). */
export interface DriftItem {
  readonly id: string;
  readonly tenantSlug: string;
  readonly locationId: string;
  readonly planId: string;
  readonly changes: ReadonlyArray<Pick<ProfileChange, "field" | "after" | "seen" | "restores">>;
  readonly state: DriftItemState;
  readonly openedAt: Date;
}

/**
 * Where approval items live. The Postgres table is migration 0075 (applied in
 * production, checked read-only 2026-12-24). A database without it fails every
 * call as a missing table (`itemTableMissing`).
 */
export interface DriftItemStore {
  /** The open item for a location, if any. */
  openFor(tenantSlug: string, locationId: string): Promise<DriftItem | null>;
  open(item: Omit<DriftItem, "id" | "state">): Promise<DriftItem>;
  /** One item by id, only while it is open and the tenant's own. */
  openItem(id: string, tenantSlug: string): Promise<DriftItem | null>;
  /** The most recently opened item for a location, in any state. */
  latestFor(tenantSlug: string, locationId: string): Promise<DriftItem | null>;
  /** Items for a location in any state, newest first. */
  history(tenantSlug: string, locationId: string): Promise<DriftItem[]>;
  /** Closes an open item of this tenant whose plan no longer matches. Anything else is left as it is. */
  supersede(id: string, tenantSlug: string, at: Date): Promise<void>;
  /** The owner's decision on an open item of this tenant. Returns whether a row changed. */
  decide(id: string, tenantSlug: string, state: "approved" | "dismissed", at: Date): Promise<boolean>;
  /** Gives a claimed approval back when nothing was written. An item opened since for the location wins. */
  reopen(id: string, tenantSlug: string): Promise<void>;
  /** INV-6: deletes every tenant's items opened before `cutoff`, in any state. Returns the count. */
  purgeOpenedBefore(cutoff: Date): Promise<number>;
  /** INV-6: deletes a tenant's items in any state, of one location when named. Returns the count. */
  deleteFor(tenantSlug: string, locationId?: string): Promise<number>;
  /** Each tenant and location that holds an item in any state, once. */
  held(): Promise<Array<{ readonly tenantSlug: string; readonly locationId: string }>>;
}

export function memoryDriftItemStore(): DriftItemStore & { all: () => DriftItem[] } {
  const rows: DriftItem[] = [];
  const drop = (gone: (r: DriftItem) => boolean): number => {
    const before = rows.length;
    rows.splice(0, rows.length, ...rows.filter((r) => !gone(r)));
    return before - rows.length;
  };
  return {
    all: () => [...rows],
    async openFor(tenantSlug, locationId) {
      return rows.find((r) => r.tenantSlug === tenantSlug && r.locationId === locationId && r.state === "open") ?? null;
    },
    async open(item) {
      const saved: DriftItem = { ...item, id: randomUUID(), state: "open" };
      rows.push(saved);
      return saved;
    },
    async openItem(id, tenantSlug) {
      return rows.find((r) => r.id === id && r.tenantSlug === tenantSlug && r.state === "open") ?? null;
    },
    async latestFor(tenantSlug, locationId) {
      return rows.filter((r) => r.tenantSlug === tenantSlug && r.locationId === locationId).at(-1) ?? null;
    },
    async history(tenantSlug, locationId) {
      return rows.filter((r) => r.tenantSlug === tenantSlug && r.locationId === locationId).reverse();
    },
    async supersede(id, tenantSlug) {
      const i = rows.findIndex((r) => r.id === id && r.tenantSlug === tenantSlug && r.state === "open");
      if (i >= 0) rows[i] = { ...rows[i]!, state: "superseded" };
    },
    async reopen(id, tenantSlug) {
      const i = rows.findIndex((r) => r.id === id && r.tenantSlug === tenantSlug && r.state === "approved");
      if (i < 0 || rows.some((r) => r.tenantSlug === tenantSlug && r.locationId === rows[i]!.locationId && r.state === "open")) return;
      rows[i] = { ...rows[i]!, state: "open" };
    },
    async decide(id, tenantSlug, state) {
      const i = rows.findIndex((r) => r.id === id && r.tenantSlug === tenantSlug && r.state === "open");
      if (i < 0) return false;
      rows[i] = { ...rows[i]!, state };
      return true;
    },
    async purgeOpenedBefore(cutoff) {
      return drop((r) => r.openedAt < cutoff);
    },
    async deleteFor(tenantSlug, locationId) {
      return drop((r) => r.tenantSlug === tenantSlug && (locationId === undefined || r.locationId === locationId));
    },
    async held() {
      return [...new Map(rows.map((r) => [JSON.stringify([r.tenantSlug, r.locationId]), { tenantSlug: r.tenantSlug, locationId: r.locationId }])).values()];
    },
  };
}

/**
 * What a tenant's drift plan may restore, or null when its tier gets no
 * question at all. `tier` is non-null only for an active or past-due plan. A
 * difference counts as dismissed while the newest item naming its field was
 * dismissed with it. Null too with no key for `seen`: nothing is compared.
 */
export async function restoreFor(tier: TierId | null, items: DriftItemStore, tenantSlug: string, locationId: string, fingerprint: Fingerprint | null): Promise<RestoreOptions | null> {
  if (!asksOwner(tier) || !fingerprint) return null;
  const leave = new Set<string>();
  const decided = new Set<string>();
  for (const item of await items.history(tenantSlug, locationId)) {
    for (const c of item.changes) {
      if (decided.has(c.field)) continue;
      decided.add(c.field);
      if (item.state === "dismissed" && c.seen) leave.add(c.seen);
    }
  }
  return { leave, only: tier !== "command", fingerprint };
}

const asksOwner = (tier: TierId | null): boolean => tier !== null && gbpPlanAllows({ tier, state: "active" });

// ------------------------------------------------------------------ the run

export interface DriftInputs {
  readonly facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
  readonly confirmed: ReadonlySet<string>;
  readonly publishedSiteUrl?: string;
}

export interface DriftRunDeps extends DriftDeps {
  readonly items: DriftItemStore;
  /** The keyed hash for `seen` (`seen-key.ts`), or null when its secret is missing. */
  readonly fingerprint: Fingerprint | null;
  /** Live connections of tenants that hold one. `unread` is told each tenant whose connections could not be read. */
  readonly connections: (unread?: (tenantSlug: string) => void) => Promise<GbpConnection[]>;
  /** The tenant's paid tier, or null when none. */
  readonly tierOf: (tenantSlug: string) => Promise<TierId | null>;
  readonly inputsOf: (tenantSlug: string) => Promise<DriftInputs | null>;
}

export type DriftRunResult =
  | { status: "disabled" }
  /** The secret that keys `seen` is missing: Google was not read and no item was touched. */
  | { status: "no_key" }
  | {
      status: "ran";
      checked: number;
      opened: number;
      unchanged: number;
      skipped: number;
      failed: number;
      /** Tenants left out of this run because their connections could not be read. */
      unread: string[];
    };

/** INV-6: the nightly delete of items older than 29 days. Without 0075 there is nothing to delete; any other error is thrown. */
export async function purgeDriftItems(items: DriftItemStore, now: Date): Promise<number> {
  try {
    return await items.purgeOpenedBefore(new Date(now.getTime() - REVIEW_CACHE_DAYS * 86_400_000));
  } catch (error) {
    if (itemTableMissing(error)) return 0;
    throw error;
  }
}

/**
 * INV-6: the items of a tenant with no live `profile_info` grant, and those of
 * a location with no live connection (revoked, or no record at all), go on the
 * next nightly run, so a delete that failed at the turn-off or the disconnect
 * is finished here. It works from the items held, not from the invitations.
 * Returns how many items went and how many tenants could not be cleared.
 */
export async function purgeWithdrawnDriftItems(items: DriftItemStore, store: Pick<GbpStore, "activeGrant" | "connections">): Promise<{ removed: number; failed: number }> {
  let held: Awaited<ReturnType<DriftItemStore["held"]>>;
  try {
    held = await items.held();
  } catch (error) {
    if (itemTableMissing(error)) return { removed: 0, failed: 0 };
    console.error(JSON.stringify({ event: "gbp.drift.delete_failed" }));
    return { removed: 0, failed: 1 };
  }
  let removed = 0;
  let failed = 0;
  for (const slug of new Set(held.map((h) => h.tenantSlug))) {
    try {
      if (!(await store.activeGrant(slug, "profile_info"))) {
        removed += await forgetDriftItems(items, slug);
        continue;
      }
      const live = new Set((await store.connections(slug)).filter((c) => !c.revokedAt).map((c) => c.ref.locationId));
      for (const h of held) if (h.tenantSlug === slug && !live.has(h.locationId)) removed += await forgetDriftItems(items, slug, h.locationId);
    } catch {
      failed++;
      console.error(JSON.stringify({ event: "gbp.drift.delete_failed", tenant: slug }));
    }
  }
  return { removed, failed };
}

/** INV-6: a disconnect or a `profile_info` turned off takes its items. Same rule on errors. Returns the count. */
export async function forgetDriftItems(items: DriftItemStore | null, tenantSlug: string, locationId?: string): Promise<number> {
  if (!items) return 0;
  try {
    return await items.deleteFor(tenantSlug, locationId);
  } catch (error) {
    if (!itemTableMissing(error)) throw error;
    return 0;
  }
}

/** PostgREST's "table not in the schema cache" (PGRST205) or Postgres's undefined_table (42P01). */
export function itemTableMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === "PGRST205" || code === "42P01";
}

export async function runDriftCheck(deps: DriftRunDeps): Promise<DriftRunResult> {
  if (!(deps.enabled ?? gbpAnyOn())) return { status: "disabled" };
  if (!deps.fingerprint) return { status: "no_key" };
  const now = deps.now ?? (() => new Date());
  const out = { checked: 0, opened: 0, unchanged: 0, skipped: 0, failed: 0 };
  const unread: string[] = [];
  const connections = await deps.connections((slug) => {
    if (deps.enabled ?? gbpOn(slug)) unread.push(slug);
  });
  for (const connection of connections) {
    if (!(deps.enabled ?? gbpOn(connection.tenantSlug))) continue;
    // One tenant failing never stops the rest.
    try {
      const tier = connection.revokedAt ? null : await deps.tierOf(connection.tenantSlug);
      if (!asksOwner(tier)) {
        out.skipped++;
        continue;
      }
      const inputs = await deps.inputsOf(connection.tenantSlug);
      if (!inputs) {
        out.skipped++;
        continue;
      }
      let restore: RestoreOptions;
      try {
        restore = (await restoreFor(tier, deps.items, connection.tenantSlug, connection.ref.locationId, deps.fingerprint))!;
      } catch (error) {
        // Without 0075 a Growth tenant is left out, as it was before; a Command tenant fails the run below.
        if (tier === "command" || !itemTableMissing(error)) throw error;
        out.skipped++;
        continue;
      }
      out.checked++;
      const r = await previewProfileSync({ connection, ...inputs, restore }, deps);
      if (r.status === "refused") {
        out.skipped++;
        continue;
      }
      const existing = await deps.items.openFor(connection.tenantSlug, connection.ref.locationId);
      if (r.status === "nothing_to_write") {
        if (existing) await deps.items.supersede(existing.id, connection.tenantSlug, now());
        out.unchanged++;
        continue;
      }
      if (existing?.planId === r.planId) {
        out.unchanged++;
        continue;
      }
      if (!existing) {
        const last = await deps.items.latestFor(connection.tenantSlug, connection.ref.locationId);
        if (last?.state === "dismissed" && last.planId === r.planId) {
          out.unchanged++;
          continue;
        }
      }
      if (existing) await deps.items.supersede(existing.id, connection.tenantSlug, now());
      // A disconnect or a turn-off can land while Google is answering, after it deleted the items.
      const live = await deps.store.liveConnectionForLocation(connection.ref.locationId);
      if (live?.id !== connection.id || !(await deps.store.activeGrant(connection.tenantSlug, "profile_info"))) {
        out.skipped++;
        continue;
      }
      await deps.items.open({
        tenantSlug: connection.tenantSlug,
        locationId: connection.ref.locationId,
        planId: r.planId,
        changes: r.plan.changes.map((c) => ({ field: c.field, after: c.after, seen: c.seen, ...(c.restores ? { restores: c.restores } : {}) })),
        openedAt: now(),
      });
      out.opened++;
    } catch (error) {
      // No item table (0075): every tenant would fail the same way. End the run as one
      // failure for the cron to report, not a count per tenant (and never a quiet success).
      if (itemTableMissing(error)) throw error;
      out.failed++;
    }
  }
  return { status: "ran", ...out, unread };
}
