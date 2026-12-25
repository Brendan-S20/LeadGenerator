import { planGetsReviewRefresh, type GbpPlanOf } from "@/app/_lib/gbp/plan";
import type { GbpStore } from "@/app/_lib/gbp/store";
import { isHealthPack } from "./drafts";
import { beginLastRead } from "./last-read";
import type { OwnerReplyDeps } from "./owner";
import type { ReviewRepliesStore } from "./store";

/**
 * Issue #69, compliance ruling on PR #945: reviews stored only to draft replies
 * go as soon as replies are off. The reply grant is revoked first, so a sync in
 * flight cannot store them again (`gbp_cache_reviews` checks the grant inside
 * its write), and then they are deleted. Their drafts go with them (the foreign
 * key cascades). With a live `site_reviews` grant the reviews stay.
 *
 * A reply whose post may have reached Google without our knowing the answer
 * holds nothing back: its attempt record (`./attempts.ts`) has no key to the
 * review and outlives it. The only call to Google from here is the one short
 * read of `./last-read.ts`, asked before the revoke while the grant is live.
 */

export interface WithdrawDeps {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  readonly alert?: (line: Record<string, string>) => void;
  readonly now?: () => Date;
  /** What the last read asks Google through; production leaves it unset. */
  readonly reading?: OwnerReplyDeps;
}

export type Withdrawal =
  | { readonly status: "kept_site" }
  | { readonly status: "deleted"; readonly removed: number }
  | { readonly status: "failed" };

export const WITHDRAW_TRIES = 3;

const alertOf = (deps: Pick<WithdrawDeps, "alert">) => deps.alert ?? ((l: Record<string, string>) => console.error(JSON.stringify(l)));

async function cachedIds(gbpStore: GbpStore, slug: string): Promise<{ connectionId: string; ids: string[] }[]> {
  const out: { connectionId: string; ids: string[] }[] = [];
  for (const c of await gbpStore.connections(slug)) {
    const ids = (await gbpStore.reviews(c.id)).map((r) => r.id);
    if (ids.length > 0) out.push({ connectionId: c.id, ids });
  }
  return out;
}

const noRead = async () => {};

/** The one read before a revoke, for a grant that is still live; after a revoke nothing is asked. */
async function lastReadWhileGranted(slug: string, deps: WithdrawDeps): Promise<() => Promise<void>> {
  const { gbpStore, replies, alert, now, reading } = deps;
  const granted = await gbpStore.activeGrant(slug, "reviews").catch(() => null);
  return granted ? beginLastRead(slug, { gbpStore, replies, deps: { ...reading, replies, alert, now } }) : noRead;
}

/** Revokes the reply grant and deletes what it alone allowed us to keep. Never throws; a failure is reported. */
export async function withdrawReplyContent(slug: string, deps: WithdrawDeps): Promise<Withdrawal> {
  const { gbpStore } = deps;
  let finishRead = await lastReadWhileGranted(slug, deps);
  for (let attempt = 1; attempt <= WITHDRAW_TRIES; attempt += 1) {
    try {
      await gbpStore.revokeGrants(slug, ["reviews"], (deps.now ?? (() => new Date()))());
      // Never throws, so a read that failed does not stop the delete.
      await finishRead();
      finishRead = noRead;
      if (await gbpStore.activeGrant(slug, "site_reviews")) return { status: "kept_site" };
      let removed = 0;
      for (const { connectionId, ids } of await cachedIds(gbpStore, slug)) {
        await gbpStore.deleteReviews(connectionId, ids);
        removed += ids.length;
      }
      return { status: "deleted", removed };
    } catch {
      // Every step repeats safely.
    }
  }
  alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
  return { status: "failed" };
}

/**
 * Nothing refreshes these (the plan, or a health practice), so no stored copy stays: every cached review
 * (its reply draft goes with it) and the rating snapshot. The connection, the
 * grants and the attempt records stay, so moving back up refills at the next
 * sync. Safe to run again. Never throws; a failure is reported.
 */
export async function removeUnrefreshedContent(slug: string, deps: Pick<WithdrawDeps, "gbpStore" | "alert">): Promise<Withdrawal> {
  const { gbpStore } = deps;
  let removed = 0;
  for (let attempt = 1; attempt <= WITHDRAW_TRIES; attempt += 1) {
    try {
      for (const c of await gbpStore.connections(slug)) {
        if (c.snapshotFetchedAt) await gbpStore.clearSnapshot(c.id);
        const ids = (await gbpStore.reviews(c.id)).map((r) => r.id);
        if (ids.length > 0) await gbpStore.deleteReviews(c.id, ids);
        removed += ids.length;
      }
      return { status: "deleted", removed };
    } catch {
      // Every step repeats safely.
    }
  }
  alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
  return { status: "failed" };
}

export interface SweepDeps extends WithdrawDeps {
  /** Read to decide whether the plan gets a daily refresh. A read that fails deletes nothing. */
  readonly subscription: GbpPlanOf;
  /** Whether the plan still includes drafted replies (`replyPlanAllows`). */
  readonly planAllows: (slug: string) => Promise<boolean>;
  /** The tenant's industry pack id. */
  readonly packOf: (slug: string) => Promise<string | null>;
}

export interface SweepOutcome {
  readonly removed: number;
  readonly failed: number;
}

/**
 * `site_reviews` is off. The stored rating snapshot goes. With no `reviews`
 * grant either, every cached review goes too. With it, what only `site_reviews`
 * allowed goes: reviews from before the reply grant (or undated) that hold no
 * reply row. Safe to run again. Never throws; a failure is reported.
 */
export async function removeAfterSiteReviewsOff(slug: string, deps: Pick<WithdrawDeps, "gbpStore" | "replies" | "alert">): Promise<Withdrawal> {
  const { gbpStore, replies } = deps;
  let removed = 0;
  for (let attempt = 1; attempt <= WITHDRAW_TRIES; attempt += 1) {
    try {
      const grant = await gbpStore.activeGrant(slug, "reviews");
      const replied = new Set(grant ? (await replies.list(slug)).map((r) => r.reviewId) : []);
      for (const c of await gbpStore.connections(slug)) {
        if (c.snapshotFetchedAt) await gbpStore.clearSnapshot(c.id);
        const gone = (await gbpStore.reviews(c.id)).filter((r) => !grant || !(r.createdAt?.getTime() > grant.grantedAt.getTime() || replied.has(r.id))).map((r) => r.id);
        if (gone.length > 0) await gbpStore.deleteReviews(c.id, gone);
        removed += gone.length;
      }
      return { status: "deleted", removed };
    } catch {
      // Every step repeats safely.
    }
  }
  alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
  return { status: "failed" };
}

/**
 * The daily catch-up: a plan with no daily review refresh, a health practice,
 * a reply-only customer who left Command, and a delete that failed earlier, the one after `site_reviews` was
 * turned off included.
 */
export async function sweepReplyContent(deps: SweepDeps): Promise<SweepOutcome> {
  const { gbpStore } = deps;
  let removed = 0;
  let failed = 0;
  // Every connection starts with an invitation, so this is every tenant that can hold reviews.
  for (const slug of new Set((await gbpStore.invites()).map((i) => i.tenantSlug))) {
    try {
      const replying = await gbpStore.activeGrant(slug, "reviews");
      const showing = await gbpStore.activeGrant(slug, "site_reviews");
      // Read first: if either fails, nothing below runs for this tenant. A health practice is never
      // refreshed or shown, whatever its plan; no type set is not one.
      if (!planGetsReviewRefresh(await deps.subscription(slug)) || isHealthPack(await deps.packOf(slug))) {
        // The reply grant goes as before; then whatever `site_reviews` had kept.
        const withdrawn = replying ? await withdrawReplyContent(slug, deps) : null;
        const dropped = await removeUnrefreshedContent(slug, deps);
        for (const step of [withdrawn, dropped]) if (step?.status === "deleted") removed += step.removed;
        if (withdrawn?.status === "failed" || dropped.status === "failed") failed += 1;
        continue;
      }
      let out: Withdrawal;
      const pack = replying && (await deps.planAllows(slug)) ? await deps.packOf(slug) : undefined;
      if (pack !== undefined) {
        // No type set is our data gap, not a withdrawn consent: drafting and posting already pause on it
        // (`packRefusesReplies`), the grant stays, and ops is asked to set the type.
        if (!pack) alertOf(deps)({ event: "review_reply.no_type", tenant: slug });
        if (showing) continue;
        out = await removeAfterSiteReviewsOff(slug, deps);
      } else {
        if (!replying) {
          if (showing) continue;
          // Nothing cached to withdraw can still leave a rating snapshot behind.
          if ((await cachedIds(gbpStore, slug)).length === 0) {
            if ((await gbpStore.connections(slug)).some((c) => c.snapshotFetchedAt) && (await removeAfterSiteReviewsOff(slug, deps)).status === "failed") failed += 1;
            continue;
          }
        }
        out = await withdrawReplyContent(slug, deps);
        // With `site_reviews` off the snapshot goes too.
        if (!showing && out.status !== "failed") {
          for (const c of await gbpStore.connections(slug)) if (c.snapshotFetchedAt) await gbpStore.clearSnapshot(c.id);
        }
      }
      if (out.status === "failed") failed += 1;
      else if (out.status === "deleted") removed += out.removed;
    } catch {
      failed += 1;
      alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
    }
  }
  return { removed, failed };
}
