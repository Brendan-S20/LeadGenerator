import { randomUUID } from "node:crypto";
import { createHash } from "node:crypto";
import { pendingFieldsFrom, planProfileSync, type ProfileChange, type ProfileSyncPlan, type RestoreOptions } from "@/lib/providers/gbp";
import type { BusinessFacts } from "@/lib/schemas/site";
import type { GbpProvider } from "@/lib/providers/types";
import { ConsentError, ConsentRecordError, withConsent, type ConsentStore } from "@/lib/consent";
import { noticeReady } from "@/app/_lib/owner-notices/gate";
import { enqueueNotice } from "@/app/_lib/owner-notices/outbox";
import { appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import { SITE_REVIEWS_CLASS } from "./consent";
import { PROFILE_SYNC_ACTION, lastWrittenValues, type GbpConnection, type GbpStore } from "./store";
import { gbpOn } from "@/app/_lib/test-site/switch";

/**
 * Profile and review sync for one connection (issue #64).
 *
 * Profile. Two steps (slice 64-A): `previewProfileSync` shows the owner the
 * plan, and `syncProfile` writes it only once the owner approved that exact
 * plan by its id. Never a nightly reconciliation of the whole profile
 * (compliance finding 1, item d). It reads
 * Google's pending updates and our last written values, plans, and writes
 * through `withConsent` on the `profile_info` grant, which logs one
 * `action_log` row for the sync with our values only (INV-1, INV-6). The row's
 * `notified_at` stays null until the owner notice goes, and the 36-hour alert
 * watches it (INV-2). Nothing is written unless that notice can be sent
 * (`owner-notices/gate.ts`). If the write lands and the row does not, the
 * notice is queued anyway, ops is alerted, and `ConsentRecordError` is thrown
 * on; the write is never retried.
 *
 * Reviews. Read the newest page and replace the cache with it, dated now, on
 * the `site_reviews` grant. The purge removes anything older than 29 days.
 */

export interface SyncDeps {
  readonly enabled?: boolean;
  readonly store: GbpStore;
  readonly gbp: GbpProvider;
  readonly now?: () => Date;
  /** Tests only. Whether the change notice can be sent. Falls back to `noticeReady("gbp_change")`. */
  readonly noticeReady?: () => Promise<boolean>;
  /** Tests only. Queues the notice for a write whose action row was lost. Falls back to the outbox. */
  readonly queueUnrecorded?: (notice: UnrecordedWrite) => Promise<unknown>;
  /** Tests only. The ops alert line. Falls back to `console.error`. */
  readonly alert?: (line: Record<string, string>) => void;
}

export interface UnrecordedWrite {
  readonly slug: string;
  /** Stands in for the action id that was never written. */
  readonly key: string;
  readonly changes: readonly ProfileChange[];
  readonly at: Date;
}

function queueUnrecordedNotice(n: UnrecordedWrite): Promise<boolean> {
  return enqueueNotice(appOutboxStore(), {
    tenantSlug: n.slug,
    dedupeKey: n.key,
    payload: { kind: "gbp_change", actionId: n.key, changes: n.changes.map(({ field, label, after }) => ({ field, label, after })), changedAt: n.at.toISOString() },
    now: n.at,
  });
}

export type ProfileSyncResult =
  | { status: "written"; changes: readonly ProfileChange[]; actionId: string; plan: ProfileSyncPlan }
  | { status: "nothing_to_write"; plan: ProfileSyncPlan }
  /** The plan is no longer the one the owner approved. Nothing was written; show the owner this one. */
  | { status: "plan_changed"; plan: ProfileSyncPlan; planId: string }
  /** `no_notice`: the owner notice for this write cannot be sent, so nothing was read from or written to Google. */
  | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" | "no_notice" };

/** The store as `withConsent` reads it. Tenant ids here are slugs, as everywhere in the store. */
export function consentStoreOf(store: GbpStore, now: () => Date): ConsentStore & { lastId: () => string | null } {
  let lastId: string | null = null;
  return {
    lastId: () => lastId,
    async liveGrant(tenantId, cls) {
      const g = await store.activeGrant(tenantId, cls);
      return g ? { id: g.id, tenantId, class: cls, grantedAt: g.grantedAt, revokedAt: g.revokedAt } : null;
    },
    async recordAction(row) {
      const saved = await store.logAction({
        tenantSlug: row.tenantId,
        consentGrantId: row.consentGrantId,
        class: row.class,
        action: row.action,
        target: row.target ?? "",
        payload: row.payload,
        performedAt: now(),
      });
      lastId = saved.id;
      return { actionLogId: saved.id };
    },
  };
}

/** What the owner approves on /account: the profile, the facts and the published link for one connection. */
export interface ProfileSyncArgs {
  readonly connection: GbpConnection;
  readonly facts: Pick<BusinessFacts, "phone" | "hours" | "serviceArea" | "services">;
  readonly confirmed: ReadonlySet<string>;
  readonly publishedSiteUrl?: string;
  /** The drift check and its approval only (`planProfileSync`). */
  readonly restore?: RestoreOptions;
}

export type ProfileSyncPreview =
  | { status: "preview"; plan: ProfileSyncPlan; planId: string }
  | { status: "nothing_to_write"; plan: ProfileSyncPlan }
  | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

/**
 * The id of one exact plan: a sha256 over the patch it would write, in a fixed
 * key order. A drift plan also covers every change's `seen`, the keyed hash of
 * what Google showed, so a later change there is a different plan, whether or
 * not we had ever written that field. The owner approves this id, not "whatever
 * is current", so a fact or a profile that moves between the preview and the
 * approval can never send Google something the owner did not see (issue #64,
 * slice 64-A; Terms §3). Apart from the keyed `seen` it carries our values only
 * (INV-6).
 */
export function planIdOf(plan: ProfileSyncPlan): string {
  const canonical = (v: unknown): unknown =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]))
      : v;
  const seen = plan.changes.flatMap((c) => (c.seen ? [c.seen] : []));
  const named = seen.length > 0 ? { patch: plan.patch, seen } : plan.patch;
  return createHash("sha256").update(JSON.stringify(canonical(named))).digest("hex");
}

async function planFor(args: ProfileSyncArgs, deps: SyncDeps): Promise<{ refused: "disabled" | "revoked" | "no_consent" } | { plan: ProfileSyncPlan }>;
async function planFor(args: ProfileSyncArgs, deps: SyncDeps, forWrite: true): Promise<{ refused: "disabled" | "revoked" | "no_consent" | "no_notice" } | { plan: ProfileSyncPlan }>;
async function planFor(args: ProfileSyncArgs, deps: SyncDeps, forWrite = false): Promise<{ refused: "disabled" | "revoked" | "no_consent" | "no_notice" } | { plan: ProfileSyncPlan }> {
  if (!(deps.enabled ?? gbpOn(args.connection.tenantSlug))) return { refused: "disabled" };
  const { connection } = args;
  if (connection.revokedAt) return { refused: "revoked" };
  if (!(await deps.store.activeGrant(connection.tenantSlug, "profile_info"))) return { refused: "no_consent" };
  // A write we could not tell the owner about is refused before Google is asked anything.
  if (forWrite && !(await (deps.noticeReady ?? (() => noticeReady("gbp_change")))())) return { refused: "no_notice" };
  const [location, suggested, lastWritten] = await Promise.all([
    deps.gbp.getLocation(connection.ref),
    deps.gbp.listSuggestedEdits(connection.ref),
    lastWrittenValues(deps.store, connection.tenantSlug, connection.ref.locationId),
  ]);
  return {
    plan: planProfileSync({
      facts: args.facts,
      confirmed: args.confirmed,
      location,
      publishedSiteUrl: args.publishedSiteUrl,
      pendingOnGoogle: pendingFieldsFrom(suggested),
      lastWritten,
      restore: args.restore,
    }),
  };
}

/**
 * Slice 64-A, step one: what a sync would write, for the owner to read. Reads
 * Google and our action log; writes nothing anywhere and logs nothing.
 */
export async function previewProfileSync(args: ProfileSyncArgs, deps: SyncDeps): Promise<ProfileSyncPreview> {
  const r = await planFor(args, deps);
  if ("refused" in r) return { status: "refused", reason: r.refused };
  if (r.plan.changes.length === 0) return { status: "nothing_to_write", plan: r.plan };
  return { status: "preview", plan: r.plan, planId: planIdOf(r.plan) };
}

/**
 * Slice 64-A, step two: the owner approved `approvedPlanId`. Plan again from
 * fresh reads and write only when the plan is still that exact one; anything
 * else comes back `plan_changed` with the new plan for the owner to see, and
 * nothing is written. This is the only path that writes a profile: there is
 * no write on a fact change and no nightly reconciliation (compliance
 * finding 1, item d).
 *
 * The write goes through `withConsent` on the `profile_info` grant, which logs
 * one `action_log` row with our values only (INV-1, INV-6). Its `notified_at`
 * stays null until the owner notice goes, and the 36-hour alert watches it
 * (INV-2). If the write lands and the row does not, `withConsent` throws
 * `ConsentRecordError` for the job runner to raise as an ops alert; it is
 * never retried.
 */
export async function syncProfile(args: ProfileSyncArgs & { approvedPlanId: string }, deps: SyncDeps): Promise<ProfileSyncResult> {
  const r = await planFor(args, deps, true);
  if ("refused" in r) return { status: "refused", reason: r.refused };
  const { plan } = r;
  if (plan.changes.length === 0) return { status: "nothing_to_write", plan };
  const planId = planIdOf(plan);
  if (planId !== args.approvedPlanId) return { status: "plan_changed", plan, planId };

  const { connection } = args;
  const isLive = async () => (await deps.store.liveConnectionForLocation(connection.ref.locationId))?.id === connection.id;
  const disconnected = new Error("disconnected before the write");
  const consent = consentStoreOf(deps.store, deps.now ?? (() => new Date()));
  try {
    await withConsent(
      consent,
      {
        tenantId: connection.tenantSlug,
        class: "profile_info",
        action: PROFILE_SYNC_ACTION,
        target: `locations/${connection.ref.locationId}`,
        payload: () => ({ changes: plan.changes.map((c) => ({ field: c.field, after: c.after })) }),
      },
      async (grant) => {
        // Read here, after the grant, with nothing awaited between this and the
        // write: a second location keeps the grant live, so it cannot stand in.
        if (!(await isLive())) throw disconnected;
        return deps.gbp.updateInfo({ ref: connection.ref, patch: plan.patch, consentGrantId: grant.id });
      },
    );
  } catch (error) {
    // A disconnect of the last location takes the grant too, so `withConsent` refuses first.
    if (error === disconnected || (error instanceof ConsentError && !(await isLive()))) return { status: "refused", reason: "revoked" };
    if (error instanceof ConsentRecordError) {
      // Google has the change but action_log does not, so neither the usual
      // notice nor the 36-hour alert would fire. Queue one and tell ops:
      // identifiers only. The write is not repeated.
      const at = (deps.now ?? (() => new Date()))();
      const alert = deps.alert ?? ((line: Record<string, string>) => console.error(JSON.stringify(line)));
      alert({ event: "gbp.profile_sync.unrecorded_write", tenant: connection.tenantSlug, connection: connection.id, grant: error.consentGrantId });
      // Random: the plan id derives from Google's value. Made once, as the write is never repeated.
      const key = `unrecorded:${randomUUID()}`;
      await (deps.queueUnrecorded ?? queueUnrecordedNotice)({ slug: connection.tenantSlug, key, changes: plan.changes, at });
    }
    throw error;
  }
  return { status: "written", changes: plan.changes, actionId: consent.lastId()!, plan };
}

export type ReviewSyncResult = { status: "synced"; count: number } | { status: "refused"; reason: "disabled" | "revoked" | "no_consent" };

/** A read for drafting replies. `answeredIds` are the reviews we already hold a reply row for. */
export interface DraftingRead {
  readonly answeredIds: () => Promise<readonly string[]>;
}

export async function syncReviews(connection: GbpConnection, deps: SyncDeps, opts: { readonly forDrafting?: DraftingRead } = {}): Promise<ReviewSyncResult> {
  if (!(deps.enabled ?? gbpOn(connection.tenantSlug))) return { status: "refused", reason: "disabled" };
  if (connection.revokedAt) return { status: "refused", reason: "revoked" };
  // `site_reviews` covers the cache and the site. The reply consent ("draft a reply
  // to each new review") covers reading the newest page and storing the reviews
  // posted after the grant, plus any we already hold a reply for (#69).
  const consentNow = async (): Promise<"site" | "drafting" | null> => {
    if (await deps.store.activeGrant(connection.tenantSlug, SITE_REVIEWS_CLASS)) return "site";
    return opts.forDrafting && (await deps.store.activeGrant(connection.tenantSlug, "reviews")) ? "drafting" : null;
  };
  const consent = await consentNow();
  if (!consent) return { status: "refused", reason: "no_consent" };
  const now = deps.now?.() ?? new Date();
  const [page, location] = await Promise.all([deps.gbp.listReviews(connection.ref), consent === "site" ? deps.gbp.getLocation(connection.ref) : null]);
  // A disconnect or a revoked grant can land while Google is answering. Read
  // both again before caching, so nothing comes back after disconnect deleted
  // it (compliance finding 10, INV-6).
  const live = await deps.store.liveConnectionForLocation(connection.ref.locationId);
  if (live?.id !== connection.id) return { status: "refused", reason: "revoked" };
  const still = await consentNow();
  if (!still) return { status: "refused", reason: "no_consent" };
  let reviews = page.reviews;
  // Either read saying drafting keeps the filter: `site_reviews` turned on and
  // then off around the Google call must not store what was posted before the grant.
  if (consent === "drafting" || still === "drafting") {
    const grant = await deps.store.activeGrant(connection.tenantSlug, "reviews");
    if (!grant) return { status: "refused", reason: "no_consent" };
    // The cache function deletes what is missing here, and a reply row goes with its review.
    const answered = new Set(await opts.forDrafting!.answeredIds());
    reviews = reviews.filter((r) => r.createdAt.getTime() > grant.grantedAt.getTime() || answered.has(r.id));
  }
  // Then the store checks both again inside the write itself (one database
  // transaction in postgres, 0062): the condition on PR #161. A run for drafting
  // alone stores the reviews and no snapshot, which is what the site is built from.
  const outcome = await deps.store.cacheReviews(
    connection.id,
    now,
    reviews.map((r) => ({ ...r, connectionId: connection.id, fetchedAt: now })),
    still === "site" && location
      ? {
          newReviewUri: location.newReviewUri ?? null,
          mapsUri: location.mapsUri ?? null,
          averageRating: page.averageRating ?? null,
          totalReviewCount: page.totalReviewCount ?? null,
        }
      : null,
  );
  if (outcome === "no_consent") return { status: "refused", reason: "no_consent" };
  if (outcome !== "cached") return { status: "refused", reason: "revoked" };
  return { status: "synced", count: reviews.length };
}

/**
 * The age at which cached Business Profile Content goes: 29 days, inside
 * Google's 30-day cap with a day's margin for a nightly job (0046 M1). The
 * live feed uses the same cutoff.
 */
export const REVIEW_CACHE_DAYS = 29;

/** INV-6: the nightly purge. */
export async function purgeExpired(store: GbpStore, now: Date = new Date()): Promise<number> {
  return store.purgeBefore(new Date(now.getTime() - REVIEW_CACHE_DAYS * 86_400_000));
}
