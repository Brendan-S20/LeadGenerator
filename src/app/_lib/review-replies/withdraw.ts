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

export interface SweepDeps extends WithdrawDeps {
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
 * `site_reviews` has just been turned off. With no `reviews` grant either, every
 * cached review goes at once. With it, what only `site_reviews` allowed goes:
 * reviews from before the reply grant (or undated) that hold no reply row.
 * Never throws; a failure is reported.
 */
export async function removeAfterSiteReviewsOff(slug: string, deps: Pick<WithdrawDeps, "gbpStore" | "replies" | "alert">): Promise<void> {
  const { gbpStore, replies } = deps;
  for (let attempt = 1; attempt <= WITHDRAW_TRIES; attempt += 1) {
    try {
      const grant = await gbpStore.activeGrant(slug, "reviews");
      const replied = new Set(grant ? (await replies.list(slug)).map((r) => r.reviewId) : []);
      for (const c of await gbpStore.connections(slug)) {
        const gone = (await gbpStore.reviews(c.id)).filter((r) => !grant || !(r.createdAt?.getTime() > grant.grantedAt.getTime() || replied.has(r.id))).map((r) => r.id);
        if (gone.length > 0) await gbpStore.deleteReviews(c.id, gone);
      }
      return;
    } catch {
      // Every step repeats safely.
    }
  }
  alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
}

/**
 * The daily catch-up: a reply-only customer who left Command or became a health
 * practice, and a delete that failed earlier.
 */
export async function sweepReplyContent(deps: SweepDeps): Promise<SweepOutcome> {
  const { gbpStore } = deps;
  let removed = 0;
  let failed = 0;
  // Every connection starts with an invitation, so this is every tenant that can hold reviews.
  for (const slug of new Set((await gbpStore.invites()).map((i) => i.tenantSlug))) {
    try {
      if (await gbpStore.activeGrant(slug, "reviews")) {
        if ((await deps.planAllows(slug)) && !isHealthPack(await deps.packOf(slug))) continue;
      } else if ((await gbpStore.activeGrant(slug, "site_reviews")) || (await cachedIds(gbpStore, slug)).length === 0) {
        continue;
      }
      const out = await withdrawReplyContent(slug, deps);
      if (out.status === "failed") failed += 1;
      else if (out.status === "deleted") removed += out.removed;
    } catch {
      failed += 1;
      alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
    }
  }
  return { removed, failed };
}
