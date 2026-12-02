import { loadSubscription } from "@/app/_lib/billing/store";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { loadReplyDraftTenantSlugs } from "@/app/_lib/ops/reply-draft-tenants";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { postApprovedReplies } from "./owner";

/**
 * Issue #69: the daily job that posts owner-approved review replies to
 * Google. Scheduled by `/api/cron/review-posts`, after the draft cron. It
 * only calls `postApprovedReplies` (`./owner.ts`) per tenant; that function
 * keeps every rule: Command only, no health pack, only `approved` rows, the
 * owner's approved text (an edit saved before Approve included), the claim,
 * and a reply already on Google retires ours instead of replacing it.
 *
 * Both flags first: while `GBP_ENABLED` or `REVIEW_REPLIES_LIVE` is false the
 * run answers `off` before it lists a tenant, reads a subscription or a reply
 * row, builds a poster, or calls Google. `enabled` is for tests only and
 * falls back to the flags; no production file may pass it.
 *
 * No email: the posted-reply notice is not sent here. The outcome is counts
 * only, never a tenant, a review, a reply, a Google id or an address, and the
 * poster's alerts are logged by `idFreeAlert` (event and tenant only).
 */

type Sub = Parameters<typeof postApprovedReplies>[1];
type PostOutcome = Awaited<ReturnType<typeof postApprovedReplies>>;

export interface ReviewPostBatchDeps {
  /** Tests only. Falls back to both flags. */
  readonly enabled?: boolean;
  /** Candidate slugs. Production: the ops loader (Command, active or past_due); the plan is checked again by the poster. */
  readonly tenants: () => Promise<readonly string[]>;
  readonly subscription: (slug: string) => Promise<Sub>;
  /** Production: `postApprovedReplies` with no overrides (flags, wiring, manager-account poster). */
  readonly post: (slug: string, subscription: Sub) => Promise<PostOutcome>;
}

export type ReviewPostBatchOutcome =
  | { readonly status: "off" }
  | { readonly status: "ran"; readonly tenants: number; readonly posted: number; readonly refused: number; readonly failed: number };

export function defaultReviewPostBatchDeps(): ReviewPostBatchDeps {
  return {
    tenants: () => loadReplyDraftTenantSlugs(),
    subscription: (slug) => loadSubscription(slug),
    post: (slug, subscription) => postApprovedReplies(slug, subscription, { alert: idFreeAlert }),
  };
}

/**
 * The poster's operator alerts, as this cron logs them: the event and the
 * tenant only. A review id is Google's id, and grant and action-log ids are
 * not needed to act, so none reaches a log line from this job.
 */
export function idFreeAlert(line: Record<string, string>): void {
  console.error(JSON.stringify({ event: line.event ?? "review_reply.alert", tenant: line.tenant ?? "" }));
}

export async function runReviewPostBatch(deps: ReviewPostBatchDeps): Promise<ReviewPostBatchOutcome> {
  if (!(deps.enabled ?? (GBP_ENABLED && REVIEW_REPLIES_LIVE))) return { status: "off" };
  let tenants = 0;
  let posted = 0;
  let refused = 0;
  let failed = 0;
  for (const slug of await deps.tenants()) {
    tenants++;
    try {
      const run = await deps.post(slug, await deps.subscription(slug));
      if (run.status === "refused") refused++;
      else {
        posted += run.posted;
        failed += run.failed;
      }
    } catch {
      failed++;
    }
  }
  return { status: "ran", tenants, posted, refused, failed };
}
