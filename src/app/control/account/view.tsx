import { tierById } from "@/lib/providers/billing";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { ACCOUNT_PRIVATE_LINK_LINE, cancelConfirmation } from "@/app/_lib/accounts/copy";
import { disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { AccountStatusLine, type AccountStatusView } from "./status";

/**
 * The account page's markup, a pure render of what `page.tsx` read: no
 * session, store, provider or request here, so a test and the screenshot run
 * render the exact page the customer gets for any state (paused included,
 * which needs a provider read the page does in `page.tsx`). The two server
 * actions are passed in, never imported, so this module has no server-only
 * dependency.
 */

type FormAction = (formData: FormData) => void | Promise<void>;

export interface AccountViewProps {
  readonly businessName: string;
  /** The signed-in session's own address. */
  readonly email: string;
  readonly subscription: SubscriptionRecord;
  readonly previewLink: string | null;
  /** True when the plan is paused, or the pause read failed: no renewal date either way. */
  readonly hideRenewal: boolean;
  readonly statusView: AccountStatusView;
  readonly query: { readonly error?: string; readonly canceled?: string };
  readonly cancelAction: FormAction;
  readonly chooseTierAction: FormAction;
}

export function AccountView({
  businessName,
  email,
  subscription,
  previewLink,
  hideRenewal,
  statusView,
  query,
  cancelAction,
  chooseTierAction,
}: AccountViewProps) {
  return (
    <main className="account np-container-narrow">
      <style>{ACCOUNT_CSS}</style>
      <header>
        <a href="/" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{businessName}</h1>
        <p className="np-small signed-in-as">Signed in as {email}</p>
      </header>

      {query.canceled && subscription.canceledAt ? (
        <p className="confirm" role="status">
          {cancelConfirmation(new Date(subscription.canceledAt).toLocaleDateString())}
        </p>
      ) : null}
      {errorMessage(query.error)}

      <section className="status np-card">
        <AccountStatusLine view={statusView} />
        {subscription.state === "active" || subscription.state === "past_due" ? (
          <PublishedPanel subscription={subscription} previewLink={previewLink} hideRenewal={hideRenewal} />
        ) : (
          previewLink && (
            <p className="preview-link np-small">
              Preview: <a href={previewLink}>{previewLink}</a>
            </p>
          )
        )}
      </section>

      {(subscription.state === "claimed" || subscription.state === "canceled") && (
        <section className="pick">
          <h2 className="np-h2">{subscription.state === "canceled" ? "Resubscribe" : "Choose a plan"}</h2>
          <TierLadder onAction={chooseTierAction} />
        </section>
      )}

      {(subscription.state === "active" || subscription.state === "past_due") && (
        <section className="cancel">
          <form action={cancelAction}>
            <button type="submit" className="np-btn np-btn-ghost cancel-btn">
              Cancel subscription
            </button>
          </form>
          <p className="np-small fine">
            Immediate. Month to month, no retention offer, no fee for canceling. Billing stops the
            moment you confirm.
          </p>
        </section>
      )}

      {subscription.receipts.length > 0 ? (
        <section className="receipts">
          <h2 className="np-h2">Receipts</h2>
          <ul>
            {subscription.receipts.map((r) => (
              <li key={r.key}>
                <span className="test-marker">TEST</span> {new Date(r.at).toLocaleDateString()},{" "}
                {tierById(r.tier).name} plan, ${r.priceUsd}.00
              </li>
            ))}
          </ul>
          <p className="np-disclosure">{DISCLOSURE_GBP}</p>
        </section>
      ) : null}
    </main>
  );
}

function PublishedPanel({
  subscription,
  previewLink,
  hideRenewal,
}: {
  subscription: SubscriptionRecord;
  previewLink: string | null;
  hideRenewal: boolean;
}) {
  const tier = subscription.tier ? tierById(subscription.tier) : null;
  return (
    <div className="published">
      {/* INV-28 ruling 2026-09-27 (sprint gg) item 3: only with a link to
          point at. `safePreviewLink` is null when PREVIEW_SHARE_SECRET is
          unset, and "the link below" would then name nothing. */}
      {previewLink ? <p className="np-body">{ACCOUNT_PRIVATE_LINK_LINE}</p> : null}
      {tier ? <p className="np-disclosure">{disclosureFee(tier)}</p> : null}
      {/* No renewal date while paused (collection is paused with behavior
          void, so the page does not announce a charge that will not happen),
          nor when the pause read failed, since that could be a pause. */}
      {subscription.currentPeriodEnd && !hideRenewal ? (
        <p className="np-small">Next renewal (synthetic, test mode): {new Date(subscription.currentPeriodEnd).toLocaleDateString()}</p>
      ) : null}
      {previewLink ? (
        <p className="preview-link np-small">
          Your site: <a href={previewLink}>{previewLink}</a>
        </p>
      ) : null}
    </div>
  );
}

const ERROR_LINES: Readonly<Record<string, string>> = {
  signed_out: "Sign in again using your claim link.",
  email_mismatch: "This link no longer matches the account on file.",
  expired: "That link expired. Ask for a new one from your claim page.",
  used: "That link was already used. Ask for a new one from your claim page.",
  single_use_unavailable: "Sign-in isn't working right now. Try your link again later.",
  bad_signature: "That link isn't valid.",
  malformed: "That link isn't valid.",
  cannot_choose_tier: "That action isn't available for your subscription's current state.",
  cannot_cancel: "That action isn't available for your subscription's current state.",
  nothing_to_cancel: "There's nothing to cancel yet.",
};

export function errorMessage(error: string | undefined) {
  if (!error) return null;
  const text = Object.hasOwn(ERROR_LINES, error) ? ERROR_LINES[error] : "Something went wrong.";
  return (
    <p className="np-error" role="alert">
      {text}
    </p>
  );
}

export const ACCOUNT_CSS = `
.account{padding:40px 20px 96px}
.account header{margin-bottom:20px}
/* Same as the claim page: accent, so the one way back reads as a link. */
.account header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px;color:var(--np-accent)}
.account h1{margin:0 0 4px}
.confirm{padding:12px 14px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt);margin:0 0 16px}
.status{margin-bottom:24px}
.state-line{margin:0 0 10px;font-weight:700;display:flex;align-items:flex-start;gap:9px}
.state-dot{width:9px;height:9px;margin-top:7px;flex:0 0 auto;border-radius:999px;background:var(--np-ink-muted)}
.state-dot.state-active{background:var(--np-accent)}
.state-dot.state-past_due{background:var(--np-danger)}
.state-dot.state-claimed{background:var(--np-ink-muted)}
.state-dot.state-paused{background:var(--np-ink-muted)}
.state-dot.state-canceled{background:var(--np-ink-muted)}
.canceled-keeps{margin:0 0 12px;display:grid;gap:12px}
.canceled-keeps .exit{display:grid;gap:8px;padding:14px 16px;background:var(--np-surface-alt);
  border-radius:var(--np-radius-m)}
.published p{margin:6px 0}
.preview-link a{word-break:break-all}
.pick h2, .receipts h2{margin:28px 0 12px}
.cancel{margin-top:24px}
.cancel-btn{border-color:var(--np-danger);color:var(--np-danger)}
.cancel .fine{margin-top:8px}
.receipts ul{list-style:none;padding:0;margin:8px 0 12px}
.receipts li{padding:8px 0;border-bottom:1px solid var(--np-line);font-size:14px}
.test-marker{font-weight:800;color:var(--np-danger);font-size:12px;letter-spacing:.04em}
`;
