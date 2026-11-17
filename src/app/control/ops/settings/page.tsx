import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { opsAccounts, opsEmailAccounts, type OpsOperatorCredential } from "@/app/_lib/ops/accounts-db";
import {
  CONFIRM_PASSWORD_FIELD,
  CSRF_FIELD,
  CURRENT_PASSWORD_FIELD,
  NEW_PASSWORD_FIELD,
  type PasswordChangeResult,
} from "@/app/_lib/ops/password-change";
import {
  ACCOUNT_AUDIT_FAILED,
  ACCOUNT_RESULT_OK,
  ACCOUNT_RESULT_TEXT,
  NO_EMAIL_NOTE,
  PASSWORD_CHANGE_NOTE,
  PASSWORD_RULES_HELP,
  READ_ONLY_NOTE,
} from "@/app/control/ops/account/copy";
import { PageHead } from "@/app/control/ops/_components/page-head";
import { etStamp } from "@/app/_lib/ops/et-time";

/**
 * /ops/account, the signed-in operator's own account (ADR-0029 decision 8).
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). A write session sees who it is (display name, email, when the
 * password was last set, when this session ends) and the password change form,
 * which posts to the one allowlisted handler `/ops/account/act` with the token
 * derived from this session's own cookie. A read-only session sees a note and
 * no form; the handler refuses it regardless.
 *
 * The `result` in the URL is a fixed code from the handler's redirect, looked
 * up in a closed table; an unknown code shows nothing and nothing from the URL
 * is echoed. No credential ever rides in it.
 */

const ACCOUNT_CSS = `
.ops-account{max-width:560px}
.ops-account dl{display:grid;grid-template-columns:max-content 1fr;gap:8px 16px;margin:0 0 28px;font-size:14px}
.ops-account dt{font-weight:700;color:var(--np-ink-muted)}
.ops-account dd{margin:0;overflow-wrap:anywhere}
.ops-account h2{font-size:17px;margin:0 0 6px;font-weight:800}
.ops-account .ops-result{margin:0 0 20px;padding:10px 12px;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:700;font-size:14px}
.ops-account .ops-result.bad{border-color:var(--np-danger)}
.ops-account form{margin:12px 0 0}
`;

function isResult(code: unknown): code is PasswordChangeResult {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(ACCOUNT_RESULT_TEXT, code);
}

function when(iso: string | null | undefined): string {
  if (!iso) return "not recorded";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "not recorded";
  // Eastern, the operator console's zone (#248).
  return etStamp(d.toISOString());
}

export default async function OpsAccountPage({
  searchParams,
}: {
  searchParams: Promise<{ result?: string; audit?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const result = isResult(q.result) ? q.result : null;
  const auditFailed = result !== null && q.audit === "failed";

  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;

  let credential: OpsOperatorCredential | null = null;
  const email = opsEmailAccounts(opsAccounts());
  if (write && email) {
    try {
      credential = await email.getOperatorCredential(write.operator.id);
    } catch {
      credential = null;
    }
  }

  return (
    <main className="ops-account">
      <style>{ACCOUNT_CSS}</style>
      <PageHead current="/ops/settings" title="Your account" purpose="Who is signed in, when the session ends, and your password." />

      {result !== null ? (
        <p className={`ops-result${ACCOUNT_RESULT_OK.has(result) ? "" : " bad"}`} role={ACCOUNT_RESULT_OK.has(result) ? "status" : "alert"}>
          {ACCOUNT_RESULT_TEXT[result]}
          {auditFailed ? ` ${ACCOUNT_AUDIT_FAILED}` : null}
        </p>
      ) : null}

      {write ? (
        <>
          <dl>
            <dt>Name</dt>
            <dd>{write.operator.displayName}</dd>
            <dt>Email</dt>
            <dd>{credential?.email ?? NO_EMAIL_NOTE}</dd>
            <dt>Password set</dt>
            <dd>{when(credential?.passwordChangedAt)}</dd>
            <dt>Session ends</dt>
            <dd>{when(write.session.expiresAt)}</dd>
          </dl>

          <h2>Change your password</h2>
          <p className="ops-note">{PASSWORD_CHANGE_NOTE}</p>
          {csrf ? (
            <form action="/ops/account/act" method="post">
              <input type="hidden" name={CSRF_FIELD} value={csrf} />
              <input type="text" name="username" autoComplete="username" value={credential?.email ?? ""} readOnly hidden />
              <div className="np-field">
                <label htmlFor={CURRENT_PASSWORD_FIELD}>Current password</label>
                <input className="np-input" id={CURRENT_PASSWORD_FIELD} name={CURRENT_PASSWORD_FIELD} type="password" autoComplete="current-password" required />
              </div>
              <div className="np-field">
                <label htmlFor={NEW_PASSWORD_FIELD}>New password</label>
                <input
                  className="np-input"
                  id={NEW_PASSWORD_FIELD}
                  name={NEW_PASSWORD_FIELD}
                  type="password"
                  autoComplete="new-password"
                  minLength={15}
                  aria-describedby="password-rules"
                  required
                />
                <p className="np-help" id="password-rules">
                  {PASSWORD_RULES_HELP}
                </p>
              </div>
              <div className="np-field">
                <label htmlFor={CONFIRM_PASSWORD_FIELD}>New password again</label>
                <input className="np-input" id={CONFIRM_PASSWORD_FIELD} name={CONFIRM_PASSWORD_FIELD} type="password" autoComplete="new-password" required />
              </div>
              <button type="submit" className="np-btn np-btn-primary">
                Change password
              </button>
            </form>
          ) : (
            <p className="ops-note">Password change needs the session signing secret, which this deployment does not have.</p>
          )}
        </>
      ) : (
        <p className="ops-note">{READ_ONLY_NOTE}</p>
      )}
    </main>
  );
}
