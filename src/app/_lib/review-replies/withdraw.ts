import type { GbpStore } from "@/app/_lib/gbp/store";
import { isHealthPack } from "./drafts";
import { isClaimed, wasTried, type ReviewRepliesStore, type ReviewReplyRow } from "./store";

/**
 * Issue #69, compliance ruling on PR #945: reviews stored only to draft replies
 * go as soon as replies are off. The reply grant is revoked first, so a sync in
 * flight cannot store them again (`gbp_cache_reviews` checks the grant inside
 * its write), and then they are deleted. Their drafts go with them (the foreign
 * key cascades). With a live `site_reviews` grant the reviews stay. Nothing
 * here calls Google.
 *
 * One exception: a reply whose post may have reached Google without our knowing
 * the answer keeps its review until the 29-day purge. Settling it needs the
 * attempt record of PR #946.
 */

export interface WithdrawDeps {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  readonly alert?: (line: Record<string, string>) => void;
  readonly now?: () => Date;
}

export type Withdrawal =
  | { readonly status: "kept_site" }
  | { readonly status: "deleted"; readonly removed: number; readonly held: number }
  | { readonly status: "failed" };

export const WITHDRAW_TRIES = 3;

const alertOf = (deps: Pick<WithdrawDeps, "alert">) => deps.alert ?? ((l: Record<string, string>) => console.error(JSON.stringify(l)));

/** A claim, or a claim given back: a call to Google may have been made for this approval. */
const unsettled = (row: ReviewReplyRow) => isClaimed(row) || wasTried(row);

async function cachedIds(gbpStore: GbpStore, slug: string): Promise<{ connectionId: string; ids: string[] }[]> {
  const out: { connectionId: string; ids: string[] }[] = [];
  for (const c of await gbpStore.connections(slug)) {
    const ids = (await gbpStore.reviews(c.id)).map((r) => r.id);
    if (ids.length > 0) out.push({ connectionId: c.id, ids });
  }
  return out;
}

/** Revokes the reply grant and deletes what it alone allowed us to keep. Never throws; a failure is reported. */
export async function withdrawReplyContent(slug: string, deps: WithdrawDeps): Promise<Withdrawal> {
  const { gbpStore, replies } = deps;
  for (let attempt = 1; attempt <= WITHDRAW_TRIES; attempt += 1) {
    try {
      await gbpStore.revokeGrants(slug, ["reviews"], (deps.now ?? (() => new Date()))());
      if (await gbpStore.activeGrant(slug, "site_reviews")) return { status: "kept_site" };
      const cached = await cachedIds(gbpStore, slug);
      if (cached.length === 0) return { status: "deleted", removed: 0, held: 0 };
      const keep = new Set((await replies.list(slug)).filter(unsettled).map((r) => r.reviewId));
      let removed = 0;
      let held = 0;
      for (const { connectionId, ids } of cached) {
        const gone = ids.filter((id) => !keep.has(id));
        held += ids.length - gone.length;
        if (gone.length > 0) await gbpStore.deleteReviews(connectionId, gone);
        removed += gone.length;
      }
      if (held > 0) alertOf(deps)({ event: "review_reply.delete_held", tenant: slug, held: String(held) });
      return { status: "deleted", removed, held };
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
  readonly held: number;
  readonly failed: number;
}

/**
 * The daily catch-up: a reply-only customer who left Command or became a health
 * practice, and a delete that failed earlier.
 */
export async function sweepReplyContent(deps: SweepDeps): Promise<SweepOutcome> {
  const { gbpStore } = deps;
  let removed = 0;
  let held = 0;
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
      else if (out.status === "deleted") {
        removed += out.removed;
        held += out.held;
      }
    } catch {
      failed += 1;
      alertOf(deps)({ event: "review_reply.delete_failed", tenant: slug });
    }
  }
  return { removed, held, failed };
}
