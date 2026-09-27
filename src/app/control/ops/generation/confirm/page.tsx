import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { defaultRebuiltResendDeps } from "@/app/_lib/ops/generation-write";
import { rebuiltResendPreflight } from "@/app/_lib/ops/rebuilt-notice-resend";
import { noticeDate } from "@/app/_lib/sites/rebuilt-notice";
import {
  CLEAR_FAILED_WHAT,
  REGENERATE_CASES,
  REGENERATE_COST_AND_UPTIME,
  REGENERATE_WHAT,
  RESEND_NOTICE_WHAT,
  RESEND_REFUSAL_TEXT,
} from "./copy";

/**
 * /ops/generation/confirm. The confirm step for the two generation writes
 * (ADR-0022 decision 4 and 6c, INV-28 clause 5 amendment condition 5).
 *
 *   regenerate    Builds a candidate beside the served site and swaps it in only
 *                 on a clean gate (ADR-0023). It spends a model call whether or
 *                 not the candidate passes and can replace what the customer's
 *                 visitors see, so the friction is the TYPED tenant slug: the
 *                 operator retypes the slug to confirm, exactly as an
 *                 owner-photo withdraw does. The page says it costs a model
 *                 call whether or not it passes and that the live site stays up.
 *   clear_failed  Clears a `qa_failed` generation so the tenant can generate
 *                 again. A failure never replaces the served version, so this
 *                 touches no live site: a PLAIN confirm suffices, and the copy
 *                 says so.
 *   resend_notice Compliance condition G2: sends again a `site_rebuilt` notice
 *                 that failed after a swap, from the pinned composer, without
 *                 regenerating. No site change and no spend: a PLAIN confirm.
 *                 The page runs the re-send's preflight (reads only) and shows
 *                 the version and the failure it is about, or the refusal.
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). The action and slug ride in the URL as plain identifiers, not
 * credentials; the CSRF token is never in the URL, it is derived server-side
 * from the operator's own session cookie and placed in the confirm form. A
 * read-only session sees the details and a note, but no form and no button: the
 * write handler refuses it regardless.
 */

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm.ops-plain .ops-confirm-box{border-color:var(--np-line)}
.ops-confirm form{margin:16px 0 0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;
  border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm.ops-plain button{border-color:var(--np-ink);background:var(--np-ink)}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
.ops-confirm ul.ops-cases{margin:0 0 10px;padding-left:20px}
.ops-confirm ul.ops-cases li{margin:0 0 6px;line-height:1.45}
.ops-confirm .ops-refused{margin:0 0 12px;padding:10px 12px;border:2px solid var(--np-danger);border-radius:var(--np-radius-s);font-weight:700}
`;

type ConfirmAction = "regenerate" | "clear_failed" | "resend_notice";

const WHAT: Readonly<Record<ConfirmAction, string>> = {
  regenerate: REGENERATE_WHAT,
  clear_failed: CLEAR_FAILED_WHAT,
  resend_notice: RESEND_NOTICE_WHAT,
};

const TITLE: Readonly<Record<ConfirmAction, string>> = {
  regenerate: "Confirm regenerate",
  clear_failed: "Confirm clear failed generation",
  resend_notice: "Confirm re-send of the rebuild notice",
};

const BUTTON: Readonly<Record<ConfirmAction, string>> = {
  regenerate: "Yes, regenerate",
  clear_failed: "Yes, clear the failed generation",
  resend_notice: "Yes, send the rebuild notice again",
};

/** What the re-send would do now: the owed version and failure, or the refusal. Reads only. */
async function resendStatus(slug: string): Promise<{ readonly line: string; readonly refused: boolean }> {
  let pre;
  try {
    pre = await rebuiltResendPreflight(slug, defaultRebuiltResendDeps());
  } catch {
    return { line: `Refused now (read_failed). ${RESEND_REFUSAL_TEXT.read_failed}`, refused: true };
  }
  if (typeof pre === "string") return { line: `Refused now (${pre}). ${RESEND_REFUSAL_TEXT[pre]}`, refused: true };
  const since = noticeDate(new Date(pre.owed.rebuiltAt));
  return { line: `Owed: the notice for the version live since ${since} did not send (${pre.owed.notice}).`, refused: false };
}

export default async function OpsGenerationConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; slug?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const action: ConfirmAction | null =
    q.action === "regenerate" || q.action === "clear_failed" || q.action === "resend_notice" ? q.action : null;
  const slug = typeof q.slug === "string" ? q.slug : "";
  if (action === null || !SLUG.test(slug)) notFound();

  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const typed = action === "regenerate";
  const resend = action === "resend_notice" ? await resendStatus(slug) : null;

  return (
    <main className={`ops-confirm${typed ? "" : " ops-plain"}`}>
      <style>{CONFIRM_CSS}</style>
      <div className="ops-head">
        <h1>{TITLE[action]}</h1>
      </div>

      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          {WHAT[action]}
        </p>

        {typed ? (
          <>
            <p className="ops-blast">{REGENERATE_COST_AND_UPTIME}</p>
            <ul className="ops-cases ops-note">
              {REGENERATE_CASES.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        ) : (
          <p className="ops-note" style={{ margin: "0 0 8px" }}>
            This is not a change to any live site, so a plain confirm is enough (no typed slug).
          </p>
        )}
        {resend ? (
          <p className={resend.refused ? "ops-refused" : "ops-note"} role={resend.refused ? "alert" : undefined} style={{ margin: "0 0 8px" }}>
            {resend.line}
          </p>
        ) : null}

        <p className="ops-note" style={{ margin: 0 }}>
          Tenant <code>{slug}</code>
        </p>

        {write && csrf ? (
          <form action="/ops/generation/act" method="post">
            <input type="hidden" name="action" value={action} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="confirm" value="1" />
            <input type="hidden" name="csrf" value={csrf} />
            {typed ? (
              <>
                <label className="ops-typed" htmlFor="typedSlug">
                  Type the tenant slug <code>{slug}</code> to confirm
                </label>
                <input id="typedSlug" type="text" name="typedSlug" autoComplete="off" spellCheck={false} required />
              </>
            ) : null}
            <button type="submit">{BUTTON[action]}</button>
            <a className="ops-cancel" href={`/ops/prospects/${slug}`}>
              Cancel
            </a>
          </form>
        ) : (
          <p className="ops-note" style={{ margin: "16px 0 0" }}>
            Sign in as a named operator to act. This session is read only.{" "}
            <a href={`/ops/prospects/${slug}`}>Back to the prospect</a>.
          </p>
        )}
      </div>
    </main>
  );
}
