import { loadProspect } from "@/app/_lib/sites/store";
import { loadSubscription } from "@/app/_lib/billing/store";
import { CLAIM_PITCH, claimHeadline, EMAIL_ASK_HELP, EMAIL_ASK_LABEL, SEND_LINK_BUTTON } from "@/app/_lib/accounts/copy";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { requestMagicLinkAction } from "./actions";

/**
 * /claim/<slug>. Reachable from the preview's owner block (the injection
 * point itself is the designer's, `src/lib/render/html.ts`; this page is
 * what it points to, and stands alone regardless of when that lands) and
 * directly. Shows the site's fold context, the full tier ladder with Growth
 * highlighted, the mandated disclosures, and asks for the owner's email.
 *
 * No tier is chosen here: choosing a tier calls `createCheckoutSession`
 * (STATE.md), which needs a signed-in account to attach the subscription to,
 * so the interactive picker lives on `/account` once the magic link has been
 * followed. This page's ladder is informational, the reason to hand over an
 * email, not itself the subscribe step.
 */
export default async function ClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ sent?: string; error?: string }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const prospect = loadProspect(slug);

  if (!prospect) {
    return (
      <main className="claim np-container-narrow">
        <style>{CSS}</style>
        <p className="np-eyebrow">Northlight</p>
        <h1 className="np-h1">Not found here</h1>
        <p className="np-body">There is no site to claim at this link. Check the link, or ask us to resend it.</p>
      </main>
    );
  }

  const subscription = loadSubscription(slug);
  const facts = prospect.facts;
  const boundAction = requestMagicLinkAction.bind(null, slug);

  return (
    <main className="claim np-container-narrow">
      <style>{CSS}</style>
      <header>
        <a href="/" className="np-eyebrow">
          Northlight
        </a>
        <h1 className="np-h1">{claimHeadline(facts.displayName)}</h1>
        <p className="np-lead">{CLAIM_PITCH}</p>
      </header>

      <section className="fold np-card">
        <dl>
          {facts.street || facts.city ? (
            <div className="row">
              <dt>Address</dt>
              <dd>
                {[facts.street, facts.city, facts.region, facts.postalCode].filter(Boolean).join(", ")}
              </dd>
            </div>
          ) : null}
          {facts.phone ? (
            <div className="row">
              <dt>Phone</dt>
              <dd>{facts.phone}</dd>
            </div>
          ) : null}
          {facts.description ? (
            <div className="row">
              <dt>What you do</dt>
              <dd>{facts.description}</dd>
            </div>
          ) : null}
        </dl>
      </section>

      <TierLadder />

      {q.sent ? (
        <section className="sent" aria-live="polite">
          <h2 className="np-h3">Check your email</h2>
          <p className="np-body">
            We sent a one-time link to sign in. It works once and expires in 15 minutes. No link
            yet? Check spam, or ask again below.
          </p>
        </section>
      ) : null}

      {subscription.ownerEmail && subscription.state !== "none" ? (
        <p className="np-small already">
          This site has already been claimed. If it&apos;s yours, enter the same email to get a
          fresh sign-in link.
        </p>
      ) : null}

      {errorMessage(q.error)}

      <form className="claim-form np-card" action={boundAction}>
        <div className="np-field">
          <label htmlFor="email">{EMAIL_ASK_LABEL}</label>
          <input
            id="email"
            name="email"
            type="email"
            required
            placeholder="you@yourbusiness.com"
            className="np-input"
          />
          <p className="np-help">{EMAIL_ASK_HELP}</p>
        </div>
        <button type="submit" className="np-btn np-btn-primary np-btn-block">
          {SEND_LINK_BUTTON}
        </button>
      </form>
    </main>
  );
}

function errorMessage(error: string | undefined) {
  if (!error) return null;
  const text =
    error === "invalid_email"
      ? "That doesn't look like an email address."
      : error === "email_mismatch"
        ? "This site is already claimed under a different email. If that's a mistake, contact us."
        : error === "unknown_slug"
          ? "There is no site to claim at this link."
          : "Something went wrong. Try again.";
  return (
    <p className="np-error" role="alert">
      {text}
    </p>
  );
}

const CSS = `
.claim{padding:40px 20px 96px}
.claim header{margin-bottom:24px}
.claim header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px}
.claim h1{margin:6px 0 10px}
.fold{margin-bottom:20px}
.fold dl{margin:0}
.fold .row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--np-line)}
.fold .row:last-child{border-bottom:0}
.fold dt{width:120px;color:var(--np-ink-muted);font-weight:600;flex-shrink:0}
.fold dd{margin:0}
.sent{margin-top:24px;padding:16px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.sent h2{margin:0 0 6px}
.already{margin-top:16px}
.claim-form{margin-top:24px}
`;
