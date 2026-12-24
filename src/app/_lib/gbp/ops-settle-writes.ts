import type { OpsAccounts } from "@/app/_lib/ops/accounts-db";
import type { GbpStore } from "./store";
import { loggedRow, recordProfileWrite, WRITE_RECHECK_MS, WRITE_SETTLE_AFTER_MS, type WriteRecoveryDeps } from "./write-recovery";
import type { ProfileWriteAttemptStore } from "./write-attempts";

/**
 * Issue #64: how the operator settles a profile write that is stuck, after
 * looking at the profile themselves. Run by hand (`scripts/profile-writes.ts`),
 * with no web surface. It never calls Google.
 *
 *   list <tenant>                      the open writes (no values)
 *   written <tenant> <attemptId>       it is on the profile: log it and queue the notice
 *   not-written <tenant> <attemptId>   it is not: remove the record. Nothing is
 *                                      sent again. Refused until 24 hours after the send.
 *
 * `written` and `not-written` take `--operator "First Last"` (a live ops
 * operator) and `--reason <code>`. One `ops_audit` row is written before
 * anything changes; with no row, nothing changes. The row records what the
 * operator set out to do, not that it finished, and the operator name is typed,
 * not verified. No profile value, location or key is printed or audited.
 */

export interface OpsSettleWritesDeps {
  readonly gbpStore: GbpStore;
  readonly attempts: ProfileWriteAttemptStore;
  readonly queueNotice?: WriteRecoveryDeps["queueNotice"];
  readonly now?: () => Date;
  readonly out: (line: string) => void;
  /** The operator lookup and the audit ledger; null where there is none, which refuses every change. */
  readonly accounts: Pick<OpsAccounts, "findOperatorByDisplayName" | "appendAudit"> | null;
}

const REASONS_FOR = {
  written: ["seen_on_profile", "owner_confirmed"],
  "not-written": ["not_on_profile", "owner_confirmed"],
} as const;

export const OPS_SETTLE_WRITES_USAGE = `usage: profile-writes list <tenant> | written <tenant> <attemptId> --operator "First Last" --reason ${REASONS_FOR.written.join("|")} | not-written <tenant> <attemptId> --operator "First Last" --reason ${REASONS_FOR["not-written"].join("|")}`;

/** Returns the exit code. */
export async function settleWriteByHand(args: readonly string[], input: OpsSettleWritesDeps): Promise<number> {
  const [verb, slug, attemptId, ...rest] = args;
  const { gbpStore, attempts, accounts, out } = input;
  const openOf = async () => (await attempts.all()).filter((a) => a.tenantSlug === slug);
  // Without this "0 open" would read as nothing stuck, when nothing can be seen.
  if (verb && !(await attempts.tableExists())) {
    out("the profile write table is missing (migration 0091 is not applied); nothing changed");
    return 1;
  }
  if (verb === "list" && slug && attemptId === undefined) {
    const open = await openOf();
    for (const a of open) out(`${a.attemptId}\tsent ${a.attemptedAt}${a.confirmedAt ? "\taccepted by Google" : ""}`);
    out(`${open.length} open`);
    return 0;
  }
  const flags = new Map<string, string>();
  for (let i = 0; i < rest.length; i += 2) flags.set(rest[i]!, rest[i + 1] ?? "");
  const operatorName = flags.get("--operator")?.trim();
  const usage = () => {
    out(OPS_SETTLE_WRITES_USAGE);
    return 2;
  };
  if ((verb !== "written" && verb !== "not-written") || !slug || !attemptId || rest.length !== 4 || !operatorName) return usage();
  const reason = REASONS_FOR[verb].find((r) => r === flags.get("--reason"));
  if (!reason) return usage();
  const attempt = (await openOf()).find((a) => a.attemptId === attemptId);
  if (!attempt) {
    out("no open write for that tenant and id");
    return 1;
  }
  const age = (input.now?.() ?? new Date()).getTime() - Date.parse(attempt.attemptedAt);
  let refused: string | null = null;
  if (verb === "not-written") {
    if (attempt.confirmedAt) refused = "Google accepted this write. Use written.";
    else if (await loggedRow(attempt, gbpStore)) refused = "this write is already in the log. Use written.";
    else if (age < WRITE_RECHECK_MS) refused = "not-written is allowed 24 hours after the send; nothing changed";
  } else if (!attempt.confirmedAt && age < WRITE_SETTLE_AFTER_MS) {
    refused = "this write may still be in flight; try again in a few minutes";
  }
  if (refused) {
    out(refused);
    return 1;
  }
  const operator = await accounts?.findOperatorByDisplayName(operatorName);
  if (!accounts || !operator || operator.disabledAt !== null) {
    out("--operator names no live ops operator; nothing changed");
    return 1;
  }
  // Before anything changes. A failed write throws, so nothing does.
  await accounts.appendAudit({
    operatorId: operator.id,
    action: verb === "written" ? "gbp.write.settle_written" : "gbp.write.settle_not_written",
    target: slug,
    detail: { attempt: attempt.attemptId, reason, operator: operator.displayName, attemptedAt: attempt.attemptedAt, grantId: attempt.grantId },
  });
  if (verb === "written") await recordProfileWrite(attempt, { store: gbpStore, ...(input.queueNotice ? { queueNotice: input.queueNotice } : {}) });
  await attempts.close(slug, attemptId);
  out(verb === "written" ? "recorded as written" : "record removed");
  return 0;
}
