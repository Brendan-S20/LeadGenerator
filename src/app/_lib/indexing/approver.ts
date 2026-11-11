/**
 * Who may approve indexing (issue #41, ADR-0055, Product blocker 3 on PR
 * #185): Brendan's operator account and nobody else. The spec says the
 * approval is "set only from an ops-only control (Brendan's account)".
 *
 * `OPS_INDEX_APPROVER_ID` holds the `ops_operators.id` of that account
 * (`npm run ops-account -- list` prints it). Unset, blank or malformed, no
 * operator may approve: the console write answers the ops 404 and the
 * approval screen shows no Approve form. Revoke stays open to every named
 * write operator, so taking a site out of search never waits on one person.
 * Owners and read-only sessions never reach either.
 */

export const OPS_INDEX_APPROVER_ID_ENV = "OPS_INDEX_APPROVER_ID";

const ID = /^[A-Za-z0-9_-]{1,128}$/;

export type ApproverEnv = Readonly<Record<string, string | undefined>>;

/** The configured approver's operator id, or null when none is set. */
export function indexApproverId(env: ApproverEnv = process.env): string | null {
  const raw = env[OPS_INDEX_APPROVER_ID_ENV]?.trim() ?? "";
  return ID.test(raw) ? raw : null;
}

/** Whether this operator may approve indexing. False whenever no approver is configured. */
export function isIndexApprover(operatorId: string, env: ApproverEnv = process.env): boolean {
  const approver = indexApproverId(env);
  return approver !== null && operatorId === approver;
}
