import { loadSubscription } from "@/app/_lib/billing/store";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { loadReplyDraftTenantSlugs } from "@/app/_lib/ops/reply-draft-tenants";
import { expireAttempts } from "./attempt-retention";
import { REVIEW_BATCH_BUDGET_MS, rotatedByDay } from "./batch-budget";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { postApprovedReplies } from "./owner";
import { replyWiring } from "./wiring";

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
 * only, never a tenant, a review, a reply, a Google id or an address. The
 * poster's alerts are logged by `idFreeAlert`: event and tenant, plus the
 * review id where ops must settle an attempt.
 *
 * Time budget (`./batch-budget.ts`): after it no tenant is started and no
 * reply is claimed. `deferred` counts the tenants left unfinished; their
 * replies stay approved, and the start moves on one tenant each day.
 */

type Sub = Parameters<typeof postApprovedReplies>[1];
type PostOutcome = Awaited<ReturnType<typeof postApprovedReplies>>;

export interface ReviewPostBatchDeps {
  /** Tests only. Falls back to both flags. */
  readonly enabled?: boolean;
  /** Candidate slugs. Production: the ops loader (Command, active or past_due); the plan is checked again by the poster. */
  readonly tenants: () => Promise<readonly string[]>;
  /** The retention limit on open attempts (`./attempt-retention.ts`). Runs with the switches off too. Returns how many ops must look at. */
  readonly expire?: () => Promise<number>;
  /** Tenants with an open attempt, whatever their plan is now: theirs are still settled. */
  readonly attemptTenants?: () => Promise<readonly string[]>;
  readonly subscription: (slug: string) => Promise<Sub>;
  /** Production: `postApprovedReplies` with no overrides (flags, wiring, manager-account poster). */
  readonly post: (slug: string, subscription: Sub, outOfTime: () => boolean) => Promise<PostOutcome>;
  readonly now?: () => Date;
  /** Tests only. Elapsed time for the budget, in milliseconds. */
  readonly clock?: () => number;
}

export type ReviewPostBatchOutcome =
  | { readonly status: "off" }
  | { readonly status: "ran"; readonly tenants: number; readonly posted: number; readonly refused: number; readonly failed: number; readonly deferred: number };

export function defaultReviewPostBatchDeps(): ReviewPostBatchDeps {
  return {
    tenants: () => loadReplyDraftTenantSlugs(),
    attemptTenants: () => replyWiring().replies.attempts.tenants(),
    expire: () => expireAttempts(replyWiring().replies.attempts, new Date(), idFreeAlert),
    subscription: (slug) => loadSubscription(slug),
    post: (slug, subscription, outOfTime) => postApprovedReplies(slug, subscription, { alert: idFreeAlert, outOfTime }),
  };
}

/**
 * The poster's operator alerts, as this cron logs them: the event and the
 * tenant. An attempt alert also names its review id, which ops needs to settle
 * it (`npm run review-attempts`). Grant and action-log ids are not needed to
 * act, so none reaches a log line from this job.
 */
export function idFreeAlert(line: Record<string, string>): void {
  const event = line.event ?? "review_reply.alert";
  const review = event.startsWith("review_reply.attempt_") && line.review ? { review: line.review } : {};
  console.error(JSON.stringify({ event, tenant: line.tenant ?? "", ...review }));
}

export async function runReviewPostBatch(deps: ReviewPostBatchDeps): Promise<ReviewPostBatchOutcome> {
  const aged = (await deps.expire?.()) ?? 0;
  if (!(deps.enabled ?? (GBP_ENABLED && REVIEW_REPLIES_LIVE))) {
    // A run that answers "failed" reaches ops through the cron alert.
    return aged > 0 ? { status: "ran", tenants: 0, posted: 0, refused: 0, failed: aged, deferred: 0 } : { status: "off" };
  }
  const clock = deps.clock ?? Date.now;
  const started = clock();
  const outOfTime = () => clock() - started >= REVIEW_BATCH_BUDGET_MS;
  let tenants = 0;
  let posted = 0;
  let refused = 0;
  let failed = aged;
  let deferred = 0;
  const slugs = [...new Set([...(await deps.tenants()), ...((await deps.attemptTenants?.()) ?? [])])];
  for (const slug of rotatedByDay(slugs, (s) => s, deps.now?.() ?? new Date())) {
    tenants++;
    if (outOfTime()) {
      deferred++;
      continue;
    }
    try {
      const run = await deps.post(slug, await deps.subscription(slug), outOfTime);
      if (run.status === "refused") refused++;
      else {
        posted += run.posted;
        failed += run.failed;
        if (run.cutShort) deferred++;
      }
    } catch {
      failed++;
    }
  }
  return { status: "ran", tenants, posted, refused, failed, deferred };
}
