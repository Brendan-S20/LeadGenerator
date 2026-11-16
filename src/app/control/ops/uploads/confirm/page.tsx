import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { WITHDRAW_PARTNER_UNKNOWN, withdrawPartnerForConfirm } from "@/app/_lib/ops/withdraw-partner";
import { WITHDRAW_PLACEMENT_LINE, withdrawPlacementForConfirm } from "@/app/_lib/ops/withdraw-placement";

/**
 * /ops/uploads/confirm. The confirm step for the two destructive owner-photo
 * writes (ADR-0022 decision 4 and 6b, INV-28 clause 5 amendment condition 5).
 *
 *   withdraw  a takedown of an APPROVED photo on the customer's own live site.
 *             The friction is the TYPED tenant slug: the operator retypes the
 *             slug to confirm, because a write on one customer's live property
 *             is not a bare "are you sure" (the compliance ruling).
 *   reject    a REJECT of a PENDING photo, which is never served. Destructive
 *             (the stored object is deleted, decision 3) but not on live
 *             property, so a plain confirm, not a typed slug.
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). The action, slug and media id ride in the URL as plain
 * identifiers, not credentials; the CSRF token is never in the URL, it is
 * derived server-side from the operator's own session cookie and placed in the
 * confirm form. A read-only session sees the details and a note, but no form and
 * no button: the write handler refuses it regardless.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm form{margin:16px 0 0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;
  border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
`;

const WHAT: Readonly<Record<"reject" | "withdraw", string>> = {
  reject:
    "Reject moves this pending photo to rejected and deletes the stored object (ADR-0019 decision 3). It can never be placed on a site. This cannot be undone from the console. A pending photo is not on any live site.",
  withdraw:
    "Withdraw removes this approved photo. The stored object is removed and the row is marked withdrawn. When the photo is on the site, the served page is rebuilt through the QA gate to drop the frame (ADR-0019 decision 6, the B4 promote).",
};

export default async function OpsUploadsConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; slug?: string; id?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const action = q.action === "reject" || q.action === "withdraw" ? q.action : null;
  const slug = typeof q.slug === "string" ? q.slug : "";
  const id = typeof q.id === "string" ? q.id : "";
  if (action === null || !SLUG.test(slug) || !UUID.test(id)) notFound();

  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const typed = action === "withdraw";
  // The half-pair ruling, item 5: the operator is told, before he acts, which
  // partner comes off with this photo and that it stays approved.
  const partner = typed ? await withdrawPartnerForConfirm(slug, id) : null;
  // Issue #66 (review of 2026-11-15): the owner's removal email goes only for
  // a photo that was on the site, so only then is it promised here.
  const placement = typed ? await withdrawPlacementForConfirm(slug, id) : null;

  return (
    <main className="ops-confirm">
      <style>{CONFIRM_CSS}</style>
      <div className="ops-head">
        <h1>Confirm {action}</h1>
      </div>

      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          {WHAT[action]}
        </p>

        {placement === "on_site" ? (
          <p className="ops-blast ops-placement" data-placement={placement}>
            This is a write on the customer&apos;s own live property, <code>{slug}</code>. {WITHDRAW_PLACEMENT_LINE.on_site}
          </p>
        ) : placement !== null ? (
          <p className="ops-note ops-placement" data-placement={placement}>
            {WITHDRAW_PLACEMENT_LINE[placement]}
          </p>
        ) : null}

        {partner?.kind === "partner" ? (
          <p className="ops-blast ops-pair-partner" data-partner={partner.partner.partner}>
            {partner.line}
          </p>
        ) : partner?.kind === "unknown" ? (
          <p className="ops-note ops-pair-partner">{WITHDRAW_PARTNER_UNKNOWN}</p>
        ) : null}

        <p className="ops-note" style={{ margin: 0 }}>
          Tenant <code>{slug}</code>, media id <code>{id}</code>
        </p>

        {write && csrf ? (
          <form action="/ops/uploads/act" method="post">
            <input type="hidden" name="action" value={action} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="id" value={id} />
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
            <button type="submit">Yes, {action} this photo</button>
            <a className="ops-cancel" href="/ops/media/uploads">
              Cancel
            </a>
          </form>
        ) : (
          <p className="ops-note" style={{ margin: "16px 0 0" }}>
            Sign in as a named operator to act. This session is read only. <a href="/ops/media/uploads">Back to uploads</a>.
          </p>
        )}
      </div>
    </main>
  );
}
