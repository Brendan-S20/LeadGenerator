import { TEST_TENANT_PREFIX, unmetRealOwnerConditions, type LinkReceipt, type Preflight } from "@/app/_lib/ops/photo-link-send";
import { PageHead } from "@/app/control/ops/_components/page-head";
import type { NavFlags } from "@/app/control/ops/_components/ops-nav";
import { REFUSAL_MESSAGE, TRANSPORT_LABEL } from "./copy";

/**
 * Issue #219: the Send photo link page's markup, pure and synchronous, so the
 * page test and the screenshot script render it from fixture props. The page
 * (`./page.tsx`) gates, loads and passes everything in. The link is not a prop:
 * there is nothing here that could draw it.
 */

export interface SendLinkViewProps {
  readonly slug: string | null;
  readonly pre: Preflight | null;
  readonly receipt: LinkReceipt | null;
  readonly write: { readonly csrf: string; readonly operator: string } | null;
  readonly resultNote: string | null;
  readonly auditNote: string | null;
  readonly notWired: boolean;
  readonly canRevoke: boolean;
  readonly flags?: NavFlags;
}

export const LINK_CSS = `
.ops-link{max-width:720px}
.ops-link .ops-link-box{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:18px 20px;margin:0 0 20px}
.ops-link .ops-link-box.ops-link-sent{border-left:4px solid var(--np-accent)}
.ops-link .ops-link-box.ops-link-refused{border-left:4px solid var(--np-danger)}
.ops-link h2{font-size:17px;margin:0 0 10px;font-weight:800}
.ops-link dl{display:grid;grid-template-columns:max-content 1fr;gap:8px 16px;margin:0 0 12px}
.ops-link dt{font-weight:700}
.ops-link dd{margin:0;overflow-wrap:anywhere}
.ops-link code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:13px}
.ops-link form{margin:14px 0 0}
.ops-link .ops-check{display:flex;gap:10px;align-items:flex-start;margin:0 0 14px;font-weight:600;line-height:1.45}
.ops-link .ops-check input{width:22px;height:22px;margin:2px 0 0;flex:0 0 auto}
.ops-link button{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border:2px solid var(--np-ink);border-radius:var(--np-radius-s);
  background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-link button.ops-revoke{background:#fff;color:var(--np-danger);border-color:var(--np-danger)}
.ops-link .ops-cancel{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;margin-left:12px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);text-decoration:none;font-weight:700}
.ops-banner{border:1px solid var(--np-line);border-left:4px solid var(--np-accent);border-radius:var(--np-radius-s);padding:12px 14px;margin:0 0 20px;max-width:720px}
.ops-banner.ops-banner-audit{border-left-color:var(--np-danger)}
@media (max-width:480px){.ops-link dl{grid-template-columns:1fr;gap:2px 0}.ops-link dd{margin:0 0 8px}.ops-link .ops-cancel{margin:10px 0 0}}
`;

/**
 * How to pick a tenant. A link, not a form: the INV-28 scan allows forms only
 * to the named write routes, and choosing a tenant writes nothing.
 */
function PickTenant() {
  return (
    <p className="ops-note" style={{ margin: 0 }}>
      Open the business in <a href="/ops/businesses">Businesses</a> and choose Send photo link. Its address is{" "}
      <code>/ops/uploads/link?slug=</code> followed by the tenant slug.
    </p>
  );
}

function Receipt({ r }: { r: LinkReceipt }) {
  return (
    <section className="ops-link-box ops-link-sent" aria-labelledby="receipt-heading">
      <h2 id="receipt-heading">Sent</h2>
      <dl>
        <dt>From</dt>
        <dd>{r.from ?? "Dev outbox (no From header)"}</dd>
        <dt>To</dt>
        <dd>{r.to}</dd>
        <dt>Reply-To</dt>
        <dd>{r.replyTo}</dd>
        <dt>Subject</dt>
        <dd>{r.subject}</dd>
        <dt>Message-ID</dt>
        <dd>
          {r.messageId ? <code>{r.messageId}</code> : "Assigned by Resend, not known here. Find it in the Resend log by the time below."}
        </dd>
        <dt>Sent by</dt>
        <dd>{TRANSPORT_LABEL[r.transport]}</dd>
        <dt>Sent at</dt>
        <dd>{r.sentAt}</dd>
        <dt>Link expires</dt>
        <dd>{r.expiresAt}, or at I&apos;m done, the photo cap, a newer link, or a revoke</dd>
      </dl>
      <p className="ops-note" style={{ margin: 0 }}>
        {r.superseded > 0 ? `${r.superseded} older open link${r.superseded === 1 ? " was" : "s were"} superseded. ` : ""}
        {r.notARealOwner ? "Sent under the not-a-real-owner statement: a test tenant only. " : ""}
        The link went only to the address above and is not shown here.
      </p>
    </section>
  );
}

function Plan({ pre, slug }: { pre: Preflight; slug: string }) {
  if (pre.kind === "refused") {
    const unmet = pre.reason === "real_owner_gate" ? unmetRealOwnerConditions().join(", ") : "";
    return (
      <section className="ops-link-box ops-link-refused" aria-labelledby="plan-heading">
        <h2 id="plan-heading">Cannot send to {slug}</h2>
        <p style={{ margin: 0 }}>
          {REFUSAL_MESSAGE[pre.reason]}
          {unmet ? ` Unmet: ${unmet}.` : ""}
        </p>
      </section>
    );
  }
  const p = pre.plan;
  return (
    <section className="ops-link-box" aria-labelledby="plan-heading">
      <h2 id="plan-heading">This email will go out</h2>
      <dl>
        <dt>Tenant</dt>
        <dd>
          {p.businessName} (<code>{p.slug}</code>)
        </dd>
        <dt>From</dt>
        <dd>{p.from ?? "Dev outbox (no From header)"}</dd>
        <dt>To</dt>
        <dd>{p.to}</dd>
        <dt>Reply-To</dt>
        <dd>{p.replyTo}</dd>
        <dt>Subject</dt>
        <dd>{p.subject}</dd>
        <dt>Sent by</dt>
        <dd>{TRANSPORT_LABEL[p.transport]}</dd>
      </dl>
      <p className="ops-note" style={{ margin: 0 }}>
        To is the claimed account&apos;s own address and cannot be changed here. The email carries a new upload link that
        works for 14 days. Any older open link for this tenant stops working.
      </p>
    </section>
  );
}

export function SendLinkView({ slug, pre, receipt, write, resultNote, auditNote, notWired, canRevoke, flags }: SendLinkViewProps) {
  return (
    <main className="ops-link">
      <style>{LINK_CSS}</style>
      <PageHead
        {...(flags ? { flags } : {})}
        current="/ops/uploads/link"
        title="Send photo link"
        purpose="Email one tenant's claimed account a link to upload photos from a phone. Review first, then send."
      />

      {resultNote ? (
        <p className="ops-banner" role="status">
          {resultNote}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-banner ops-banner-audit" role="alert">
          {auditNote}
        </p>
      ) : null}

      {receipt ? <Receipt r={receipt} /> : null}

      {!slug ? (
        <section className="ops-link-box" aria-labelledby="slug-heading">
          <h2 id="slug-heading">Which tenant?</h2>
          <PickTenant />
        </section>
      ) : null}

      {notWired ? (
        <p className="ops-banner" role="status">
          The photo link store is not wired in this process, so nothing can be sent from here.
        </p>
      ) : null}

      {slug && pre ? <Plan pre={pre} slug={slug} /> : null}

      {slug && pre?.kind === "ready" && write ? (
        <section className="ops-link-box" aria-labelledby="send-heading">
          <h2 id="send-heading">Send</h2>
          <form action="/ops/uploads/act" method="post">
            <input type="hidden" name="action" value="send_link" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="confirm" value="1" />
            <input type="hidden" name="csrf" value={write.csrf} />
            {pre.plan.needsNotARealOwner ? (
              <label className="ops-check">
                <input type="checkbox" name="notARealOwner" value="1" required />
                <span>
                  This is a test tenant (<code>{TEST_TENANT_PREFIX}</code>), not a real owner. Real owners wait until U2 and U7
                  are met.
                </span>
              </label>
            ) : null}
            <button type="submit">Send photo link</button>
            <a className="ops-cancel" href="/ops/media/uploads">
              Cancel
            </a>
          </form>
          <p className="ops-note" style={{ margin: "12px 0 0" }}>
            Sending as <strong>{write.operator}</strong>. Your name, the tenant and the time are recorded.
          </p>
        </section>
      ) : null}

      {canRevoke && write && slug ? (
        <section className="ops-link-box" aria-labelledby="revoke-heading">
          <h2 id="revoke-heading">Revoke</h2>
          <p className="ops-note" style={{ margin: 0 }}>
            Stops every open photo link for <code>{slug}</code> at once, including one sent from the command line. Photos
            already sent stay in review.
          </p>
          <form action="/ops/uploads/act" method="post">
            <input type="hidden" name="action" value="revoke_link" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="confirm" value="1" />
            <input type="hidden" name="csrf" value={write.csrf} />
            <button type="submit" className="ops-revoke">
              Revoke open links
            </button>
          </form>
        </section>
      ) : null}

      {slug && !write ? (
        <p className="ops-note">This session is read only. Sign in as a named operator to send or revoke a photo link.</p>
      ) : null}

      {slug ? (
        <section className="ops-link-box" aria-labelledby="other-heading">
          <h2 id="other-heading">Another tenant</h2>
          <PickTenant />
        </section>
      ) : null}
    </main>
  );
}
