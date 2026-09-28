import { notFound } from "next/navigation";
import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";
import { CONFIRM_REASON_CSS, WithdrawReasonFields } from "./reason-fields";

/**
 * /ops/stock/confirm. The explicit confirm step for the two destructive stock
 * writes, reject and withdraw (ADR-0022 decision 4: every destructive action
 * carries a confirm step). Approve has no confirm page: it gates on the affirmed
 * bound-3 attestation on its own form.
 *
 * A GET page, gated by `requireOperator()` first like every ops page (INV-28
 * clause 3). The action and library id ride in the URL as plain identifiers, not
 * credentials; the CSRF token is never in the URL, it is derived server-side from
 * the operator's own session cookie and placed in the confirm form. A read-only
 * session sees the details and a note, but no form and no button: only a
 * write-capable session is shown a token, and the write handler refuses it
 * regardless.
 *
 * A withdraw is the INV-29 P3 takedown (docs/03 INV-29, "Ruling 2026-09-28
 * (sprint jj)"). Its form carries a required reason select, the three codes
 * with plain labels and no free-text field anywhere (SR1). `need=reason` in
 * the URL is the handler's bounce for a POST without one.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const CONFIRM_CSS = `
.ops-confirm{max-width:640px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm form{margin:16px 0 0}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-blast{margin:0 0 8px;font-size:15px;font-weight:800;color:var(--np-danger);line-height:1.45}
${CONFIRM_REASON_CSS}
`;

const WHAT: Readonly<Record<"reject" | "withdraw", string>> = {
  reject:
    "Reject moves this pending photo to rejected and deletes its stored copies. It can never be placed on a site. This cannot be undone from the console. For a photo already rejected, this only retries deleting its stored copies.",
  withdraw:
    "Withdraw moves this approved photo to withdrawn and marks every tenant copy withdrawn, so no new placement can pick it, and the photo stops serving on every site using it at once. In the same step each of those sites is rebuilt without it, with no other photo put in its place.",
};

/**
 * The number of tenant sites currently using this library photo, or null when it
 * cannot be counted (files mode, or a store fault). Goes through the ops loader,
 * which is behind the isolation fence; the confirm page never touches listForOps.
 */
async function countLiveSites(stockPhotoId: string): Promise<number | null> {
  try {
    if (selectDataBackend() !== "postgres") return null;
    const tenants = await tenantsUsingStockPhotoForOps(stockTablesFrom(storeDb()), stockPhotoId);
    return tenants.length;
  } catch {
    return null;
  }
}

export default async function OpsStockConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ action?: string; id?: string; need?: string }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const action = q.action === "reject" || q.action === "withdraw" ? q.action : null;
  const id = typeof q.id === "string" ? q.id : "";
  if (action === null || !UUID.test(id)) notFound();

  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;

  // W1: a withdraw is a cross-tenant takedown. Show the blast radius before the
  // operator confirms: how many live sites the photo comes off at once. The count
  // comes through the ops loader (behind the fence), never listForOps directly.
  const liveSites = action === "withdraw" ? await countLiveSites(id) : null;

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

        {action === "withdraw" ? (
          <>
            <p className="ops-blast">
              {liveSites === null
                ? "This photo comes off every site currently using it at once."
                : `This photo is live on ${liveSites} site${liveSites === 1 ? "" : "s"}. Withdrawing takes it off all of them at once.`}
            </p>
            <p className="ops-note" style={{ margin: "0 0 8px" }}>
              Each claimed customer is owed an email saying which photo came down and why. That email is not approved to send
              yet, so each one lists as unsent under Needs attention on the Overview, beside any site that could not be rebuilt.
              Until it is approved, use this only when a photo must come down now, not for routine curation.
            </p>
          </>
        ) : null}

        <p className="ops-note" style={{ margin: 0 }}>
          Library id <code>{id}</code>
        </p>

        {write && csrf ? (
          <>
            <form action="/ops/stock/act" method="post">
              <input type="hidden" name="action" value={action} />
              <input type="hidden" name="id" value={id} />
              <input type="hidden" name="confirm" value="1" />
              <input type="hidden" name="csrf" value={csrf} />
              {action === "withdraw" ? <WithdrawReasonFields need={q.need === "reason"} /> : null}
              <button type="submit">Yes, {action} this photo</button>
              <a className="ops-cancel" href="/ops/stock">
                Cancel
              </a>
            </form>
          </>
        ) : (
          <p className="ops-note" style={{ margin: "16px 0 0" }}>
            Sign in as a named operator to act. This session is read only.{" "}
            <a href="/ops/stock">Back to the stock library</a>.
          </p>
        )}
      </div>
    </main>
  );
}
