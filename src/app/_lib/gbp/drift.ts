import { createHash, randomUUID } from "node:crypto";
import { pendingFieldsFrom, planProfileSync, type ProfileChange, type ProfileSyncPlan } from "@/lib/providers/gbp";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { GbpProvider } from "@/lib/providers/types";
import type { TierId } from "@/lib/billing/tier-caps";
import { GBP_ENABLED } from "./flag";
import { lastWrittenValues, type GbpConnection, type GbpStore } from "./store";

/**
 * Command drift check (issue #64, slice 64-B). READ-ONLY.
 *
 * For a Command tenant with a live connection and a live `profile_info`
 * grant, it reads the profile and compares it with the confirmed facts using
 * `planProfileSync`, then opens one owner-approval item when they differ. It
 * never calls `updateInfo`, never logs to `action_log` (that table records
 * writes, and its `notified_at` is watched by the 36-hour alert), and sends no
 * email: the 48-hour notice is still `draft_pending_compliance`.
 *
 * The item carries `planId`, a sha256 of the plan's patch, so an approval
 * names one exact plan. 64-A's `previewProfileSync` returns the same id.
 * An item holds our values only, never Google's (INV-6).
 *
 * Nothing runs while `GBP_ENABLED` is false: it answers `disabled` before it
 * reads a store, a token or Google.
 */

/** The same fingerprint 64-A's preview returns: sha256 over the patch with keys sorted. */
// TODO(64-A): import `planIdOf` / `previewProfileSync` from ./sync once forge/64a-approve-sync lands, and delete the local copies.
export function planIdOf(patch: ProfileSyncPlan["patch"]): string {
  const canon = (v: unknown): unknown =>
    Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, canon(x)])) : v;
  return createHash("sha256").update(JSON.stringify(canon(patch))).digest("hex");
}

export type DriftPreview =
  | { status: "preview"; plan: ProfileSyncPlan; planId: string }
  | { status: "nothing_to_change"; plan: ProfileSyncPlan }
  | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

export interface DriftDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly gbp: GbpProvider;
  readonly now?: () => Date;
}

/** TODO(64-A): replace with 64-A's `previewProfileSync`. Same inputs as `syncProfile`, no write. */
export async function previewDrift(
  args: {
    connection: GbpConnection;
    facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
    confirmed: ReadonlySet<string>;
    publishedSiteUrl?: string;
  },
  deps: DriftDeps,
): Promise<DriftPreview> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { status: "refused", reason: "disabled" };
  const { connection } = args;
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  if (!(await deps.store.activeGrant(connection.tenantSlug, "profile_info"))) return { status: "refused", reason: "no_consent" };
  const [location, suggested, lastWritten] = await Promise.all([
    deps.gbp.getLocation(connection.ref),
    deps.gbp.listSuggestedEdits(connection.ref),
    lastWrittenValues(deps.store, connection.tenantSlug, connection.ref.locationId),
  ]);
  const plan = planProfileSync({
    facts: args.facts,
    confirmed: args.confirmed,
    location,
    publishedSiteUrl: args.publishedSiteUrl,
    pendingOnGoogle: pendingFieldsFrom(suggested),
    lastWritten,
  });
  if (plan.changes.length === 0) return { status: "nothing_to_change", plan };
  return { status: "preview", plan, planId: planIdOf(plan.patch) };
}

// ------------------------------------------------------------ approval items

export type DriftItemState = "open" | "approved" | "dismissed" | "superseded";

/** One thing for the owner to approve. Our values only (INV-6). */
export interface DriftItem {
  readonly id: string;
  readonly tenantSlug: string;
  readonly locationId: string;
  readonly planId: string;
  readonly changes: ReadonlyArray<Pick<ProfileChange, "field" | "after">>;
  readonly state: DriftItemState;
  readonly openedAt: Date;
}

/**
 * Where approval items live. The Postgres table is migration 0075 (written,
 * NOT applied; waits for Brendan). Until it is, `appDriftItemStore()` is null
 * and the route reports `no_item_store` without calling Google.
 */
export interface DriftItemStore {
  /** The open item for a location, if any. */
  openFor(tenantSlug: string, locationId: string): Promise<DriftItem | null>;
  open(item: Omit<DriftItem, "id" | "state">): Promise<DriftItem>;
  /** Closes an open item whose plan no longer matches. */
  supersede(id: string, at: Date): Promise<void>;
}

export function memoryDriftItemStore(): DriftItemStore & { all: () => DriftItem[] } {
  const rows: DriftItem[] = [];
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
    async supersede(id) {
      const i = rows.findIndex((r) => r.id === id);
      if (i >= 0) rows[i] = { ...rows[i]!, state: "superseded" };
    },
  };
}

// ------------------------------------------------------------------ the run

export interface DriftInputs {
  readonly facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
  readonly confirmed: ReadonlySet<string>;
  readonly publishedSiteUrl?: string;
}

export interface DriftRunDeps extends DriftDeps {
  readonly items: DriftItemStore;
  /** Live connections of tenants that hold one. */
  readonly connections: () => Promise<GbpConnection[]>;
  /** The tenant's paid tier, or null when none. */
  readonly tierOf: (tenantSlug: string) => Promise<TierId | null>;
  readonly inputsOf: (tenantSlug: string) => Promise<DriftInputs | null>;
}

export type DriftRunResult =
  | { status: "disabled" }
  | { status: "ran"; checked: number; opened: number; unchanged: number; skipped: number; failed: number };

export async function runDriftCheck(deps: DriftRunDeps): Promise<DriftRunResult> {
  if (!(deps.enabled ?? GBP_ENABLED)) return { status: "disabled" };
  const now = deps.now ?? (() => new Date());
  const out = { checked: 0, opened: 0, unchanged: 0, skipped: 0, failed: 0 };
  for (const connection of await deps.connections()) {
    // One tenant failing never stops the rest.
    try {
      if (connection.revokedAt || (await deps.tierOf(connection.tenantSlug)) !== "command") {
        out.skipped++;
        continue;
      }
      const inputs = await deps.inputsOf(connection.tenantSlug);
      if (!inputs) {
        out.skipped++;
        continue;
      }
      out.checked++;
      const r = await previewDrift({ connection, ...inputs }, deps);
      if (r.status === "refused") {
        out.skipped++;
        continue;
      }
      const existing = await deps.items.openFor(connection.tenantSlug, connection.ref.locationId);
      if (r.status === "nothing_to_change") {
        if (existing) await deps.items.supersede(existing.id, now());
        out.unchanged++;
        continue;
      }
      if (existing?.planId === r.planId) {
        out.unchanged++;
        continue;
      }
      if (existing) await deps.items.supersede(existing.id, now());
      await deps.items.open({
        tenantSlug: connection.tenantSlug,
        locationId: connection.ref.locationId,
        planId: r.planId,
        changes: r.plan.changes.map((c) => ({ field: c.field, after: c.after })),
        openedAt: now(),
      });
      out.opened++;
    } catch {
      out.failed++;
    }
  }
  return { status: "ran", ...out };
}
