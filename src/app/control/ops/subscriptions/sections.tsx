import type { CustomerWriteAction, LifecycleAttention, LifecycleConfirmView } from "@/app/_lib/ops/customer-write";
import type { SubscriptionRow } from "@/app/_lib/ops/subscriptions";
import { receiptAmountText, receiptIsTest } from "@/app/_lib/billing/receipts";
import { billingLabel, billingOf, TEST_MARK } from "@/app/_lib/status/model";
import { refusalText, type LifecycleBanner } from "./banners";

/**
 * The presentational parts of /ops/subscriptions' lifecycle controls (slice
 * 6d): the outcome or refusal banner, the needs-attention list of notices
 * still owed, and the per-row control links. Pure: no store, no session, so
 * the page renders them and the screenshot renders the same components.
 *
 * The controls are plain links to the GET confirm page, never forms: the only
 * form that submits is the confirm page's, to `/ops/subscriptions/act`, the one
 * target the C4 scan allows for this slice.
 */

export const LIFECYCLE_CSS = `
.ops-life-banner{margin:0 0 16px;padding:12px 14px;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font-size:14px;line-height:1.5;max-width:90ch}
.ops-life-banner.ok{border-color:var(--np-ink)}
.ops-life-banner.warn{border-color:var(--np-danger)}
.ops-life-banner.bad{border-color:var(--np-danger);font-weight:700}
.ops-life-attn{margin:0 0 20px;padding:12px 14px;border:2px solid var(--np-danger);border-radius:var(--np-radius-m);max-width:90ch}
.ops-life-attn h2{margin:0 0 6px;font-size:16px;font-weight:800}
.ops-life-attn ul{margin:0;padding-left:18px;font-size:14px;line-height:1.6}
.ops-life-cell{min-width:300px}
@media (max-width:600px){.ops-life-cell{min-width:190px}}
.ops-life-controls{display:flex;flex-wrap:wrap;gap:6px}
.ops-life-controls a{display:inline-flex;align-items:center;min-height:36px;padding:0 10px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);font-size:13px;font-weight:700;text-decoration:none;white-space:nowrap}
.ops-life-controls a.danger{border-color:var(--np-danger);color:var(--np-danger)}
`;

export function LifecycleBannerView({ banner, auditNote }: { banner: LifecycleBanner | null; auditNote: string | null }) {
  if (banner === null && auditNote === null) return null;
  return (
    <>
      {banner ? (
        <p className={`ops-life-banner ${banner.tone}`} role={banner.tone === "ok" ? "status" : "alert"}>
          {banner.text}
          {banner.retry ? (
            <>
              {" "}
              <a href={banner.retry.href}>{banner.retry.label}</a>
            </>
          ) : null}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-life-banner bad" role="alert">
          {auditNote}
        </p>
      ) : null}
    </>
  );
}

const KIND_LABEL: Readonly<Record<LifecycleAttention["kind"], string>> = { pause: "pause", cancel: "cancel" };

const NOTICE_LABEL: Readonly<Record<string, string>> = {
  send_failed: "the notice did not send",
  held_invoices_not_voided: "notice held: an open invoice was not voided",
  // Issue #251.
  held_unpublish_failed: "notice held: the public site could not be taken down",
  owed_stripe_pause:
    "paused at Stripe, not from here: the owner was not told. Pause it here with the reason and the same resume choice as at Stripe; that sends the approved notice",
  notice_facts_missing: "the notice could not be composed",
};

/** L5 and L6: every customer who is owed a lifecycle notice, until a repeat sends it. */
export function LifecycleAttentionView({ items }: { items: readonly LifecycleAttention[] | null }) {
  if (items === null) {
    return (
      <p className="ops-note">
        Lifecycle notices owed: not readable on this deployment (the ops_audit read is not wired), so pause, cancel and
        sign-in link controls refuse.
      </p>
    );
  }
  if (items.length === 0) return null;
  return (
    <section className="ops-life-attn" aria-label="Lifecycle notices owed">
      <h2>Needs attention: {items.length} customer notice{items.length === 1 ? "" : "s"} owed</h2>
      <ul>
        {items.map((item) => (
          <li key={item.slug}>
            <span className="ops-mono">{item.slug}</span>: {KIND_LABEL[item.kind]}, {NOTICE_LABEL[item.notice] ?? item.notice}.{" "}
            <a href={`/ops/subscriptions/confirm?action=${item.kind}&slug=${item.slug}`}>
              {item.notice === "owed_stripe_pause" ? "Pause from here" : `Repeat the ${KIND_LABEL[item.kind]}`}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** The three control links for one subscription row, for a write-capable session only. */
export function RowControls({ slug, state }: { slug: string; state: string }) {
  const billed = state === "active" || state === "past_due" || state === "canceled";
  const signedUp = state !== "none";
  if (!billed && !signedUp) return <span className="ops-none">none</span>;
  return (
    <div className="ops-life-controls">
      {billed && state !== "canceled" ? <a href={`/ops/subscriptions/confirm?action=pause&slug=${slug}`}>Pause</a> : null}
      {billed ? (
        <a className="danger" href={`/ops/subscriptions/confirm?action=cancel&slug=${slug}`}>
          Cancel
        </a>
      ) : null}
      {signedUp ? <a href={`/ops/subscriptions/confirm?action=resend&slug=${slug}`}>Send sign-in link</a> : null}
    </div>
  );
}

// ------------------------------------------------------------------- table

/**
 * One subscription row. The Billing cell is the status model's billing
 * dimension (issue #168): the record's own state in words, with the Test
 * marker when the record itself says test money. The Owner cell says whether
 * an address is on file and never shows it (L8).
 */
export function SubscriptionRowView({ row, write }: { row: SubscriptionRow; write: boolean }) {
  const billing = billingOf({ subscriptionState: row.state, subscriptionLive: null, testReceipts: row.test, tenantStatus: null, lastUnpublishResult: null });
  return (
    <tr>
      <td className="ops-mono">{row.slug}</td>
      {write ? (
        <td className="ops-life-cell">
          <RowControls slug={row.slug} state={row.state} />
        </td>
      ) : null}
      <td>
        <span className="ops-state">
          <span className={`ops-dot ${dotClass(row)}`} aria-hidden="true" />
          {billingLabel({ ...billing, test: false })}
        </span>
        {billing.test ? (
          <div className="ops-test" title="The record says this money was not real">
            {TEST_MARK}
          </div>
        ) : null}
      </td>
      <td>{row.tierName ?? (row.tier ? <span className="ops-err">unknown tier: {row.tier}</span> : dash())}</td>
      <td className="ops-num">{row.priceUsd === null ? dash() : `$${row.priceUsd}`}</td>
      <td>{row.ownerEmail ? "on file" : dash()}</td>
      <td>{stamp(row.claimedAt)}</td>
      <td>{stamp(row.startedAt)}</td>
      <td>{stamp(row.currentPeriodEnd)}</td>
      <td>{stamp(row.canceledAt)}</td>
      <td>{stamp(row.publishedAt)}</td>
      <td className="ops-wrap">
        {row.receipts.length === 0 ? (
          dash()
        ) : (
          <details className="ops-body">
            <summary>
              {row.receipts.length} receipt{row.receipts.length === 1 ? "" : "s"}
            </summary>
            <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
              {row.receipts.map((receipt) => (
                <li key={receipt.key}>
                  {receiptIsTest(receipt) ? <span className="ops-test">TEST </span> : null}
                  {stamp(receipt.at)}, {receipt.tier ?? "no tier"}, {receiptAmountText(receipt)}, {receipt.type}
                </li>
              ))}
            </ul>
          </details>
        )}
      </td>
    </tr>
  );
}

function dotClass(row: SubscriptionRow): string {
  if (row.state === "active") return "ok";
  if (row.state === "past_due") return "bad";
  return "";
}

/** ISO, not a locale format: this page is read by one operator who wants the
 * same string that is in the file, and a locale render would differ between
 * the server and anyone reading a screenshot of it. */
function stamp(value: string | null) {
  if (!value) return dash();
  return <span className="ops-mono">{value.replace("T", " ").replace(/\.\d+Z$/, "Z")}</span>;
}

function dash() {
  return <span className="ops-none">not set</span>;
}

// ------------------------------------------------------------- confirm body

export const LIFECYCLE_CONFIRM_CSS = `
.ops-confirm{max-width:680px}
.ops-confirm .ops-confirm-box{border:2px solid var(--np-danger);border-radius:var(--np-radius-m);padding:20px;margin:16px 0}
.ops-confirm.ops-plain .ops-confirm-box{border-color:var(--np-line)}
.ops-confirm form{margin:16px 0 0}
.ops-confirm fieldset{border:1px solid var(--np-line);border-radius:var(--np-radius-s);margin:0 0 14px;padding:10px 14px}
.ops-confirm legend{font-weight:800;padding:0 4px}
.ops-confirm .ops-choice{display:flex;align-items:center;gap:8px;min-height:40px;font-size:15px}
.ops-confirm .ops-choice input{width:20px;height:20px;margin:0}
.ops-confirm label.ops-typed{display:block;font-weight:700;margin:0 0 6px}
.ops-confirm input[type=text],.ops-confirm input[type=date]{display:block;width:100%;max-width:320px;min-height:44px;padding:0 12px;margin:0 0 14px;box-sizing:border-box;
  border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-confirm button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-danger);
  border-radius:var(--np-radius-s);background:var(--np-danger);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-confirm.ops-plain button{border-color:var(--np-ink);background:var(--np-ink)}
.ops-confirm .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-confirm code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-confirm .ops-refused{margin:0 0 12px;padding:10px 12px;border:2px solid var(--np-danger);border-radius:var(--np-radius-s);font-weight:700}
`;

const TITLE: Readonly<Record<CustomerWriteAction, string>> = {
  pause: "Confirm pause",
  cancel: "Confirm cancel",
  resend: "Confirm sign-in link",
};

const WHAT: Readonly<Record<CustomerWriteAction, string>> = {
  // Issue #251: a pause takes the public site down (ADR-0034 decision 9); the resume webhook republishes it.
  pause:
    "Pause stops billing collection at the provider: invoices made while paused are voided, so the customer owes nothing for the paused time. The public site comes down now and the private link keeps working. When the plan resumes, the site goes back up through the publish step, or the business record shows why it could not. The customer is sent the approved pause notice after the provider confirms.",
  cancel:
    // Issue #52: each timing says what happens to the site. The webhook unpublishes on the provider's cancel event.
    "Cancel ends the subscription at the provider. Immediately: it ends now, its open invoices are voided, and the site comes down now. At period end: the paid period runs out, the site stays up until then, and it comes down when the period ends. The customer is sent the approved cancel notice after the provider confirms.",
  resend:
    "Sends the approved sign-in email to the account address on file. You never see the address or the link. At most 1 per account per 2 minutes and 10 per 24 hours; a failed send does not count toward those, only toward a ceiling of 30 attempts per 24 hours.",
};

/** The confirm page's body: pure, so the page and the screenshot render the same markup. */
export function LifecycleConfirmBody({
  act: action,
  slug,
  view,
  csrf,
  lost,
  bounced,
}: {
  /** The act. Not named `action`: the C4 scan reads any JSX `action` expression as a server action. */
  act: CustomerWriteAction;
  slug: string;
  view: LifecycleConfirmView;
  /** Null for a read-only session: no form is drawn. */
  csrf: string | null;
  /** The signed proof from the banner's link, posted back only when the view accepted it (issue #809). */
  lost?: string;
  bounced: string | null;
}) {
  const typed = action !== "resend";
  const heldCancel = action === "cancel" && view.held?.kind === "cancel" ? view.held : null;
  const unrecorded = view.unrecorded;
  return (
    <main className={`ops-confirm${typed ? "" : " ops-plain"}`}>
      <style>{LIFECYCLE_CONFIRM_CSS}</style>
      <div className="ops-head">
        <h1>{TITLE[action]}</h1>
      </div>

      <div className="ops-confirm-box">
        <p className="ops-note" style={{ marginBottom: 8 }}>
          {WHAT[action]}
        </p>
        <p className="ops-note" style={{ margin: "0 0 12px" }}>
          Tenant <code>{slug}</code>, state <code>{view.state}</code>
          {view.tierName ? <>, plan {view.tierName}</> : null}. No action_log row: this acts on our own billing and sign-in,
          never on the customer&apos;s Google presence. One ops_audit row names you.
        </p>

        {bounced ? (
          <p className="ops-refused" role="alert">
            {bounced}
          </p>
        ) : null}
        {view.preflight ? (
          <p className="ops-refused" role="alert">
            Refused now ({view.preflight}). {refusalText(view.preflight, view.retryMinutes)}
          </p>
        ) : null}
        {view.held ? (
          <p className="ops-refused" role="alert">
            A {view.held.kind} notice is still owed to this customer ({view.held.notice}). Repeat the same {view.held.kind} to send it.
          </p>
        ) : null}

        {csrf ? (
          <form action="/ops/subscriptions/act" method="post">
            <input type="hidden" name="action" value={action} />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={csrf} />
            {action === "pause" && !unrecorded ? (
              <>
                <fieldset>
                  <legend>Reason (sent to the customer as its approved line)</legend>
                  <label className="ops-choice">
                    <input type="radio" name="reason" value="customer_request" required /> The customer asked
                  </label>
                  <label className="ops-choice">
                    <input type="radio" name="reason" value="billing_question" /> A question about the bill
                  </label>
                </fieldset>
                <fieldset>
                  <legend>Resume</legend>
                  <label className="ops-choice">
                    <input type="radio" name="resume" value="until_resumed" required /> Until resumed by reply
                  </label>
                  <label className="ops-choice">
                    <input type="radio" name="resume" value="resumes_on" /> On a date
                  </label>
                  <label className="ops-typed" htmlFor="resumeOn">
                    Resume date (with &quot;On a date&quot;)
                  </label>
                  <input id="resumeOn" type="date" name="resumeOn" />
                </fieldset>
              </>
            ) : null}
            {action === "cancel" && heldCancel ? (
              <>
                <input type="hidden" name="reason" value={heldCancel.reason} />
                <input type="hidden" name="timing" value={heldCancel.timing ?? ""} />
                <p className="ops-note">
                  Repeating the held cancel: reason <code>{heldCancel.reason}</code>, timing <code>{heldCancel.timing}</code>.
                </p>
              </>
            ) : null}
            {action === "cancel" && !heldCancel && !unrecorded ? (
              <>
                <fieldset>
                  <legend>Reason (sent to the customer as its approved line)</legend>
                  <label className="ops-choice">
                    <input type="radio" name="reason" value="customer_request" required /> The customer asked
                  </label>
                  {view.pastDue ? (
                    <label className="ops-choice">
                      <input type="radio" name="reason" value="payment_failed" /> The payments did not go through (immediately only)
                    </label>
                  ) : null}
                </fieldset>
                <fieldset>
                  <legend>When it ends (no default)</legend>
                  <label className="ops-choice">
                    <input type="radio" name="timing" value="at_period_end" required /> At the end of the paid period
                  </label>
                  <label className="ops-choice">
                    <input type="radio" name="timing" value="immediately" /> Immediately, voiding open invoices
                  </label>
                </fieldset>
              </>
            ) : null}
            {unrecorded && lost ? (
              <fieldset>
                <legend>A notice that was never recorded</legend>
                <p className="ops-note">
                  This {action} landed at <code>{unrecorded.at}</code>, the customer was not told, and no row here records it. Same choices as then: reason{" "}
                  <code>{unrecorded.reason}</code>
                  {unrecorded.timing ? (
                    <>
                      , timing <code>{unrecorded.timing}</code>
                    </>
                  ) : (
                    <>
                      , resume <code>{unrecorded.resumesAt ? unrecorded.resumesAt.slice(0, 10) : "until resumed"}</code>
                    </>
                  )}
                  .
                </p>
                <label className="ops-choice">
                  <input type="checkbox" name="owed" value="1" required /> Finish this {action} and send the customer its notice.
                </label>
                <input type="hidden" name="lost" value={lost} />
                <input type="hidden" name="reason" value={unrecorded.reason} />
                {unrecorded.timing ? <input type="hidden" name="timing" value={unrecorded.timing} /> : null}
                {action === "pause" ? <input type="hidden" name="resume" value={unrecorded.resumesAt ? "resumes_on" : "until_resumed"} /> : null}
                {unrecorded.resumesAt ? <input type="hidden" name="resumeOn" value={unrecorded.resumesAt.slice(0, 10)} /> : null}
              </fieldset>
            ) : null}
            {typed ? (
              <>
                <label className="ops-typed" htmlFor="typedSlug">
                  Type the tenant slug <code>{slug}</code> to confirm
                </label>
                <input id="typedSlug" type="text" name="typedSlug" autoComplete="off" spellCheck={false} required />
              </>
            ) : (
              <input type="hidden" name="confirm" value="1" />
            )}
            <button type="submit">
              {action === "pause" ? "Pause the plan" : action === "cancel" ? "Cancel the plan" : "Yes, send the sign-in link"}
            </button>
            <a className="ops-cancel" href="/ops/businesses/subscriptions">
              Back
            </a>
          </form>
        ) : (
          <p className="ops-note" style={{ margin: "16px 0 0" }}>
            Sign in as a named operator to act. This session is read only. <a href="/ops/businesses/subscriptions">Back to subscriptions</a>.
          </p>
        )}
      </div>
    </main>
  );
}
