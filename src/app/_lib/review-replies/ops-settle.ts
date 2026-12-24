import { createHash } from "node:crypto";
import type { GbpStore } from "@/app/_lib/gbp/store";
import type { OpsAccounts } from "@/app/_lib/ops/accounts-db";
import { alertOf, isPosting } from "./post";
import type { OwnerReplyDeps } from "./owner";
import { asSettler, record, RECHECK_MS } from "./recovery";
import type { ReviewRepliesStore } from "./store";

/**
 * Issue #69: how the operator settles an attempt we could not confirm, after
 * looking at the profile themselves. Run by hand (`scripts/review-attempts.ts`),
 * with no web surface. It never calls Google.
 *
 *   list <tenant>                  the open attempts
 *   posted <tenant> <reviewId>     it is on Google: log it and queue the notice
 *   not-posted <tenant> <reviewId> it is not: remove the record. A reply still
 *                                  approved is then posted by the daily job.
 *                                  Refused until 24 hours after the last send.
 *
 * `posted` and `not-posted` take `--operator "First Last"` (a live ops
 * operator) and `--reason <code>`. One `ops_audit` row is written before
 * anything changes; with no row, nothing changes. The row records what the
 * operator set out to do, not that it finished, and the operator name is typed,
 * not verified. The reason is a fixed code that fits the verb
 * and the review is stored as a hash, so the row can hold no review text,
 * reviewer name or reply words.
 */

export interface OpsSettleDeps {
  readonly gbpStore: GbpStore;
  readonly replies: ReviewRepliesStore;
  readonly deps?: OwnerReplyDeps;
  readonly now?: () => Date;
  readonly out: (line: string) => void;
  /** The operator lookup and the audit ledger; null where there is none, which refuses every change. */
  readonly accounts: Pick<OpsAccounts, "findOperatorByDisplayName" | "appendAudit"> | null;
}

export const OPS_SETTLE_REASONS = ["seen_on_profile", "not_on_profile", "owner_confirmed", "review_removed"] as const;

/** The reasons that fit each verb. */
const REASONS_FOR: Readonly<Record<"posted" | "not-posted", readonly (typeof OPS_SETTLE_REASONS)[number][]>> = {
  posted: ["seen_on_profile", "owner_confirmed"],
  "not-posted": ["not_on_profile", "owner_confirmed", "review_removed"],
};

export const OPS_SETTLE_USAGE = `usage: review-attempts list <tenant> | posted <tenant> <reviewId> --operator "First Last" --reason ${REASONS_FOR.posted.join("|")} | not-posted <tenant> <reviewId> --operator "First Last" --reason ${REASONS_FOR["not-posted"].join("|")}`;

/** Returns the exit code. */
export async function settleByHand(args: readonly string[], input: OpsSettleDeps): Promise<number> {
  const [verb, slug, reviewId, ...rest] = args;
  const { gbpStore, replies, accounts, deps = {}, out } = input;
  if (verb === "list" && slug && reviewId === undefined) {
    const open = await replies.attempts.list(slug);
    for (const a of open) out(`${a.reviewId}\tsent ${a.sentAt}${a.confirmedAt ? "\taccepted by Google" : ""}`);
    out(`${open.length} open`);
    return 0;
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) flags.set(rest[i]!, rest[i + 1] ?? "");
  const operatorName = flags.get("--operator")?.trim();
  const reason = OPS_SETTLE_REASONS.find((r) => r === flags.get("--reason"));
  if ((verb !== "posted" && verb !== "not-posted") || !slug || !reviewId || rest.length !== 4 || !operatorName || !reason || !REASONS_FOR[verb].includes(reason)) {
    out(OPS_SETTLE_USAGE);
    return 2;
  }
  const found = await replies.attempts.get(slug, reviewId);
  if (!found) {
    out("no open attempt for that tenant and review");
    return 1;
  }
  // Google accepted the write, so it cannot be "not posted".
  if (verb === "not-posted" && found.confirmedAt) {
    out("Google accepted this write. Use posted.");
    return 1;
  }
  const operator = await accounts?.findOperatorByDisplayName(operatorName);
  if (!accounts || !operator || operator.disabledAt !== null) {
    out("--operator names no live ops operator; nothing changed");
    return 1;
  }
  const ctx = { gbpStore, replies, gbp: null, now: input.now?.() ?? new Date(), deps, alert: alertOf(deps) };
  let refused: string | null = null;
  const outcome = await asSettler(found, ctx, async (claimed) => {
    // Read again now that the claim is held: Google's answer may have been recorded since the first read.
    const attempt = await replies.attempts.get(slug, reviewId);
    const row = await replies.get(slug, reviewId);
    if (!attempt || attempt.grantId !== claimed.grantId || attempt.sentAt !== claimed.sentAt) {
      refused = "the attempt changed; nothing changed";
      return "unresolved";
    }
    if (verb === "not-posted" && attempt.confirmedAt) refused = "Google accepted this write. Use posted.";
    else if (row && isPosting(row, ctx.now)) refused = "a post is in progress; nothing changed";
    else if (verb === "not-posted" && ctx.now.getTime() - Date.parse(attempt.sentAt) < RECHECK_MS) refused = "not-posted is allowed 24 hours after the last send; nothing changed";
    if (refused) return "unresolved";
    // Before anything changes. A failed write throws, so nothing does.
    await accounts.appendAudit({
      operatorId: operator.id,
      action: verb === "posted" ? "review_reply.settle_posted" : "review_reply.settle_not_posted",
      target: slug,
      detail: { review: createHash("sha256").update(reviewId).digest("hex").slice(0, 32), reason, operator: operator.displayName, sentAt: attempt.sentAt, grantId: attempt.grantId },
    });
    if (verb === "posted") return await record(attempt, ctx);
    await replies.attempts.close(slug, reviewId);
    return "cleared";
  });
  if (refused) {
    out(refused);
    return 1;
  }
  out(outcome === "recorded" ? "recorded as posted" : outcome === "cleared" ? "record removed" : "not settled, try again in a few minutes");
  return outcome === "recorded" || outcome === "cleared" ? 0 : 1;
}
