import { NextResponse, type NextRequest } from "next/server";
import { refusalBody } from "@/app/_lib/preview-gate";
import { admitSignIn } from "@/app/control/ops/enter/gate-state";
import { SIGN_IN_FAILURE_DELAY_MS } from "@/app/control/ops/enter/sign-in-form";
import { opsAccounts, opsEmailAccounts, type ResolvedOpsSession } from "./accounts-db";
import { isSameOrigin, verifyOpsCsrf } from "./csrf";
import { hashOperatorSecret, OPS_SESSION_COOKIE, verifyOperatorSecret } from "./gate";
import { passwordRefusal, type PasswordRefusal } from "./operator-password";
import { originOf } from "./session-cookie";
import { recordOpsAudit, thrownKind, withAuditFlag } from "./write-audit";

/**
 * The signed-in operator changes their own password at /ops/account (ADR-0029
 * decision 8, Deploy A). Reached only from
 * `src/app/control/ops/account/act/route.ts`, whose first statement is
 * `requireWriteOperator()`: a read-only `OPS_TOKEN` session, or a revoked,
 * expired or disabled one, is refused with the 404 there and never arrives.
 * `gate` is the resolved, live write session, and the change is always to
 * `gate.operator`'s own row. No operator can change another's password here.
 *
 * In order, each step refusing before the next runs:
 *   1. the body is the urlencoded form, byte-capped; else the 404;
 *   2. CSRF (INV-28 clause 5 amendment, condition 5): the origin, and the
 *      token bound to this session's cookie; else the 404;
 *   3. the email-capable backing exists (the ADR-0029 join point); else
 *      `unavailable`, nothing changed;
 *   4. the new password twice, equal, and passing the NIST rules
 *      (`operator-password.ts`, with this operator's email); else the rule's
 *      result. These compare no secret, so they spend no reservation;
 *   5. one reservation in the shared gate state (`admitSignIn`, INV-28
 *      clause 4, ADR-0029 decision 6): every POST that compares a password
 *      counts toward the 100 in 24 hours. At the cap or on a counter fault,
 *      `refused` with no comparison. The reservation is taken after the body
 *      is read (the token is in the body): reserve-then-recount immediately
 *      before the comparison is what bounds comparisons, wherever the read is;
 *   6. the current password against the operator's stored hash; wrong is
 *      `refused` after the sign-in failure delay;
 *   7. the new hash and `password_changed_at` written; then every OTHER
 *      session of this operator revoked (decision 7), this one kept; then one
 *      `operator.password_changed` row in `ops_audit`, through
 *      `recordOpsAudit`, recording how many sessions were revoked and never a
 *      password, a hash or any part of one.
 *
 * A write that throws at step 7's first write changed nothing and records
 * nothing (ADR-0024). If the revoke throws after the password is set, the row
 * still lands with the failure's class in `detail`, and the result tells the
 * operator to revoke by the CLI.
 *
 * Result words live in `src/app/control/ops/account/copy.ts`; the redirect
 * carries only a fixed code, never a value from the request.
 */

export const PASSWORD_CHANGE_AUDIT_ACTION = "operator.password_changed";

export const CURRENT_PASSWORD_FIELD = "current";
export const NEW_PASSWORD_FIELD = "password";
export const CONFIRM_PASSWORD_FIELD = "confirm";
export const CSRF_FIELD = "csrf";

export type PasswordChangeResult =
  | "changed"
  | "revoke_failed"
  | "mismatch"
  | "refused"
  | "unavailable"
  | "failed"
  | PasswordRefusal;

const ACCOUNT_PATH = "/ops/account";
/** Three password fields at most 128 characters each, urlencoded, and a token. */
const MAX_BODY_BYTES = 4096;

/** The standard ops refusal: a 404, never a 405 or a 401, per ADR-0008. */
export function passwordChangeRefusal(): NextResponse {
  return new NextResponse(refusalBody(), {
    status: 404,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store, private",
      "x-robots-tag": "noindex, nofollow",
    },
  });
}

function seeOther(req: NextRequest, result: PasswordChangeResult, audited = true): NextResponse {
  const path = withAuditFlag(`${ACCOUNT_PATH}?result=${result}`, audited);
  const res = NextResponse.redirect(new URL(path, originOf(req)), 303);
  res.headers.set("cache-control", "no-store, private");
  res.headers.set("x-robots-tag", "noindex, nofollow");
  return res;
}

async function readForm(req: NextRequest): Promise<URLSearchParams | null> {
  const type = (req.headers.get("content-type") ?? "").toLowerCase();
  if (!type.startsWith("application/x-www-form-urlencoded")) return null;
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return null;
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (text.length > MAX_BODY_BYTES) return null;
  return new URLSearchParams(text);
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function applyPasswordChange(req: NextRequest, gate: ResolvedOpsSession, now: () => Date = () => new Date()): Promise<NextResponse> {
  const form = await readForm(req);
  if (form === null) return passwordChangeRefusal();
  const cookie = req.cookies.get(OPS_SESSION_COOKIE)?.value ?? "";
  if (!isSameOrigin(req) || !verifyOpsCsrf(cookie, form.get(CSRF_FIELD))) return passwordChangeRefusal();

  const accounts = opsEmailAccounts(opsAccounts());
  if (accounts === null) return seeOther(req, "unavailable");
  const operator = gate.operator;

  const next = form.get(NEW_PASSWORD_FIELD) ?? "";
  if (next !== (form.get(CONFIRM_PASSWORD_FIELD) ?? "")) return seeOther(req, "mismatch");
  let email: string | null;
  try {
    email = (await accounts.getOperatorCredential(operator.id))?.email ?? null;
  } catch {
    return seeOther(req, "unavailable");
  }
  const rule = passwordRefusal(next, { email });
  if (rule !== null) return seeOther(req, rule);

  if ((await admitSignIn()) !== "open") {
    await wait(SIGN_IN_FAILURE_DELAY_MS);
    return seeOther(req, "refused");
  }
  if (!verifyOperatorSecret(form.get(CURRENT_PASSWORD_FIELD) ?? "", operator.secretScrypt)) {
    await wait(SIGN_IN_FAILURE_DELAY_MS);
    return seeOther(req, "refused");
  }

  try {
    await accounts.setOperatorPassword(operator.id, { secretScrypt: hashOperatorSecret(next), passwordChangedAt: now() });
  } catch (err) {
    console.error(`[ops] password change not written: ${thrownKind(err)}`);
    return seeOther(req, "failed");
  }

  let detail: Record<string, unknown>;
  let result: PasswordChangeResult;
  try {
    const revoked = await accounts.revokeOperatorSessions(operator.id, { exceptSessionId: gate.session.id });
    detail = { otherSessionsRevoked: revoked };
    result = "changed";
  } catch (err) {
    detail = { otherSessionsRevoked: "failed", thrown: thrownKind(err) };
    result = "revoke_failed";
  }

  const audited = await recordOpsAudit({ operatorId: operator.id, action: PASSWORD_CHANGE_AUDIT_ACTION, target: operator.id, detail });
  return seeOther(req, result, audited);
}
