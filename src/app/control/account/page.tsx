import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { tierById } from "@/lib/providers/billing";
import { currentSession } from "@/app/_lib/accounts/current-session";
import { ACCOUNT_STATE_COPY, CANCELED_KEEPS, cancelConfirmation } from "@/app/_lib/accounts/copy";
import { disclosureFee, DISCLOSURE_GBP } from "@/app/_lib/billing/copy";
import { EXPORT_PROFILE, EXPORT_SITE } from "@/lib/render/html";
import { mintPreviewToken } from "@/app/_lib/preview-token";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { cancelAction, chooseTierAction } from "./actions";

const TENANT_ROOT = process.env.TENANT_ROOT_DOMAIN ?? "customerready.app";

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
      <main className="account np-container-narrow">
        <style>{CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not signed in</h1>
        <p className="np-body">Use the link from your claim email, or claim your site again to get a fresh one.</p>
        {errorMessage(q.error)}
      </main>
    );
  }

  const prospect = await loadProspect(session.slug);
  const subscription = await loadSubscription(session.slug);
  const businessName = prospect?.facts.displayName ?? session.slug;
  const previewLink = await safePreviewLink(session.slug);

  return (
    <main className="account np-container-narrow">
      <style>{CSS}</style>
      <header>
        <a href="/" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{businessName}</h1>
        <p className="np-small signed-in-as">Signed in as {session.email}</p>
      </header>

      {q.canceled && subscription.canceledAt ? (
        <p className="confirm" role="status">
          {cancelConfirmation(new Date(subscription.canceledAt).toLocaleDateString())}
        </p>
      ) : null}
      {errorMessage(q.error)}

      <section className="status np-card">
        <p className="state-line" data-state={subscription.state}>
          <span className={`state-dot state-${subscription.state}`} aria-hidden="true" />
          {stateCopy(subscription.state)}
        </p>
        {subscription.state === "canceled" ? (
          <div className="canceled-keeps">
            <p className="np-body">{CANCELED_KEEPS}</p>
            {/* Two paragraphs, profile first, never merged (INV-26). They
                are set apart from the sentence above so the seven-day number
                visibly governs the profile line and nothing else. */}
            <div className="exit">
              <p className="np-disclosure">{EXPORT_PROFILE}</p>
              <p className="np-disclosure">{EXPORT_SITE}</p>
            </div>
          </div>
        ) : null}
        {subscription.state === "active" || subscription.state === "past_due" ? (
          <PublishedPanel subscription={subscription} previewLink={previewLink} />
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
}: {
  subscription: Awaited<ReturnType<typeof loadSubscription>>;
  previewLink: string | null;
}) {
  const tier = subscription.tier ? tierById(subscription.tier) : null;
  return (
    <div className="published">
      <p className="np-body">
        It goes live at your own domain once we finish connecting domains, no action needed from
        you; until then it&apos;s reachable at the preview link below.
      </p>
      {tier ? <p className="np-disclosure">{disclosureFee(tier)}</p> : null}
      {subscription.currentPeriodEnd ? (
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
    <p className="np-error" role="alert">
      {text}
    </p>
  );
}

const CSS = `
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
