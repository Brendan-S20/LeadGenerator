import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { tierById } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ACCOUNT_STATE_COPY, CANCELED_KEEPS, cancelConfirmation } from "@/app/_lib/accounts/copy";
import { disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { cancelAction, chooseTierAction } from "./actions";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "northlight.site";

/**
 * /account. The owner's site, subscription state, tier, next renewal
 * (synthetic), a cancel button, and receipts. Publish semantics are stated
 * honestly, per the sprint brief: published and billed in test; this goes
 * live on the owner's own domain once domains are wired, and the site
 * stays noindex behind a share token until then. No stronger claim than
 * that appears anywhere on this page.
 */
export default async function AccountPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; canceled?: string }>;
}) {
  const q = await searchParams;
  const session = await currentSession();

  if (!session) {
    return (
      <main className="account">
        <style>{CSS}</style>
        <h1>Not signed in</h1>
        <p>Use the link from your claim email, or claim your site again to get a fresh one.</p>
        {errorMessage(q.error)}
      </main>
    );
  }

  const prospect = loadProspect(session.slug);
  const subscription = loadSubscription(session.slug);
  const businessName = prospect?.facts.displayName ?? session.slug;
  const previewLink = await safePreviewLink(session.slug);

  return (
    <main className="account">
      <style>{CSS}</style>
      <header>
        <p className="kicker">Northlight</p>
        <h1>{businessName}</h1>
        <p className="signed-in-as">Signed in as {session.email}</p>
      </header>

      {q.canceled && subscription.canceledAt ? (
        <p className="confirm" role="status">
          {cancelConfirmation(new Date(subscription.canceledAt).toLocaleDateString())}
        </p>
      ) : null}
      {errorMessage(q.error)}

      <section className="status">
        <p className="state-line" data-state={subscription.state}>
          {stateCopy(subscription.state)}
        </p>
        {subscription.state === "canceled" ? <p className="canceled-keeps">{CANCELED_KEEPS}</p> : null}
        {subscription.state === "active" || subscription.state === "past_due" ? (
          <PublishedPanel subscription={subscription} previewLink={previewLink} />
        ) : (
          previewLink && (
            <p className="preview-link">
              Preview: <a href={previewLink}>{previewLink}</a>
            </p>
          )
        )}
      </section>

      {(subscription.state === "claimed" || subscription.state === "canceled") && (
        <section className="pick">
          <h2>{subscription.state === "canceled" ? "Resubscribe" : "Choose a plan"}</h2>
          <TierLadder onAction={chooseTierAction} />
        </section>
      )}

      {(subscription.state === "active" || subscription.state === "past_due") && (
        <section className="cancel">
          <form action={cancelAction}>
            <button type="submit">Cancel subscription</button>
          </form>
          <p className="fine">
            Immediate. Month to month, no retention offer, no fee for canceling. Billing stops the
            moment you confirm.
          </p>
        </section>
      )}

      {subscription.receipts.length > 0 ? (
        <section className="receipts">
          <h2>Receipts</h2>
          <ul>
            {subscription.receipts.map((r) => (
              <li key={r.key}>
                <span className="test-marker">TEST</span> {new Date(r.at).toLocaleDateString()},{" "}
                {tierById(r.tier).name} plan, ${r.priceUsd}.00
              </li>
            ))}
          </ul>
          <p className="disclosure">{DISCLOSURE_GBP}</p>
        </section>
      ) : null}
    </main>
  );
}

function PublishedPanel({
  subscription,
  previewLink,
}: {
  subscription: ReturnType<typeof loadSubscription>;
  previewLink: string | null;
}) {
  const tier = subscription.tier ? tierById(subscription.tier) : null;
  return (
    <div className="published">
      <p>
        Billed in test mode. Your site is built and paid for. It goes live at your own domain once
        we finish connecting domains, no action needed from you; until then it&apos;s reachable at
        the preview link below.
      </p>
      {tier ? <p className="disclosure">{disclosureFee(tier)}</p> : null}
      {subscription.currentPeriodEnd ? (
        <p>Next renewal (synthetic, test mode): {new Date(subscription.currentPeriodEnd).toLocaleDateString()}</p>
      ) : null}
      {previewLink ? (
        <p className="preview-link">
          Your site: <a href={previewLink}>{previewLink}</a>
        </p>
      ) : null}
    </div>
  );
}

function stateCopy(state: keyof typeof ACCOUNT_STATE_COPY | "none"): string {
  if (state === "none") return "Not claimed.";
  return ACCOUNT_STATE_COPY[state];
}

async function safePreviewLink(slug: string): Promise<string | null> {
  try {
    const token = await mintPreviewToken(slug);
    return `https://${slug}.${TENANT_ROOT}/?k=${token}`;
  } catch {
    // PREVIEW_SHARE_SECRET unset in this environment. Not fatal to the
    // account page, just nothing to link to yet.
    return null;
  }
}

function errorMessage(error: string | undefined) {
  if (!error) return null;
  const text =
    error === "signed_out"
      ? "Sign in again using your claim link."
      : error === "email_mismatch"
        ? "This link no longer matches the account on file."
        : error === "expired"
          ? "That link expired. Ask for a new one from your claim page."
          : error === "bad_signature" || error === "malformed"
            ? "That link isn't valid."
            : error === "cannot_choose_tier" || error === "cannot_cancel"
              ? "That action isn't available for your subscription's current state."
              : error === "nothing_to_cancel"
                ? "There's nothing to cancel yet."
                : "Something went wrong.";
  return (
    <p className="error" role="alert">
      {text}
    </p>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
.account{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:720px;margin:0 auto;padding:32px 20px 96px;color:#14201b}
.kicker{margin:0;font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#136a4e}
h1{font-size:26px;margin:6px 0 4px;letter-spacing:-.02em}
.signed-in-as{color:#576460;margin:0 0 20px;font-size:14px}
.confirm{padding:10px 14px;border:1px solid #136a4e;border-radius:8px;margin:0 0 14px}
.error{color:#a3271f;margin:0 0 14px}
.status{border:1px solid #e2e7e4;border-radius:10px;padding:16px;margin-bottom:20px}
.state-line{margin:0 0 8px;font-weight:600}
.canceled-keeps{margin:0 0 8px;font-size:14px;color:#576460}
.published p{margin:6px 0}
.disclosure{font-size:13px;color:#576460}
.preview-link a{word-break:break-all}
.pick h2, .cancel, .receipts h2{margin-top:24px}
.cancel button{padding:10px 18px;border-radius:8px;border:1px solid #a3271f;background:none;color:#a3271f;font-size:15px}
.cancel .fine{color:#576460;font-size:13px;margin-top:8px}
.receipts ul{list-style:none;padding:0;margin:8px 0}
.receipts li{padding:6px 0;border-bottom:1px solid #e2e7e4;font-size:14px}
.test-marker{font-weight:700;color:#a3271f;font-size:12px;letter-spacing:.04em}
@media (prefers-color-scheme:dark){
  .account{color:#f2f4f3;background:#14201b}
  .status{border-color:#2c3a34}
  .receipts li{border-color:#2c3a34}
}
`;
