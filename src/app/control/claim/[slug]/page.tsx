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
      <main className="claim">
        <style>{CSS}</style>
        <h1>Not found here</h1>
        <p>There is no site to claim at this link. Check the link, or ask us to resend it.</p>
      </main>
    );
  }

  const subscription = loadSubscription(slug);
  const facts = prospect.facts;
  const boundAction = requestMagicLinkAction.bind(null, slug);

  return (
    <main className="claim">
      <style>{CSS}</style>
      <header>
        <p className="kicker">Northlight</p>
        <h1>{claimHeadline(facts.displayName)}</h1>
        <p className="lead">{CLAIM_PITCH}</p>
      </header>

      <section className="fold">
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
          <h2>Check your email</h2>
          <p>
            We sent a one-time link to sign in. It works once and expires in 15 minutes. No link
            yet? Check spam, or ask again below.
          </p>
        </section>
      ) : null}

      {subscription.ownerEmail && subscription.state !== "none" ? (
        <p className="already">
          This site has already been claimed. If it&apos;s yours, enter the same email to get a
          fresh sign-in link.
        </p>
      ) : null}

      {errorMessage(q.error)}

      <form className="claim-form" action={boundAction}>
        <label htmlFor="email">{EMAIL_ASK_LABEL}</label>
        <input id="email" name="email" type="email" required placeholder="you@yourbusiness.com" />
        <p className="help">{EMAIL_ASK_HELP}</p>
        <button type="submit">{SEND_LINK_BUTTON}</button>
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
    <p className="error" role="alert">
      {text}
    </p>
  );
}

const CSS = `
:root{color-scheme:light dark}
*{box-sizing:border-box}
.claim{font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  max-width:720px;margin:0 auto;padding:32px 20px 96px;color:#14201b}
.kicker{margin:0;font-size:13px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:#136a4e}
h1{font-size:28px;margin:6px 0 8px;letter-spacing:-.02em}
.lead{color:#576460;margin:0 0 20px}
.fold dl{margin:0}
.fold .row{display:flex;gap:12px;padding:6px 0;border-bottom:1px solid #e2e7e4}
.fold dt{width:120px;color:#576460;font-weight:600;flex-shrink:0}
.fold dd{margin:0}
.sent{margin-top:20px;padding:14px;border:1px solid #136a4e;border-radius:8px}
.sent h2{margin:0 0 6px;font-size:16px}
.already,.error{margin-top:14px;font-size:14px}
.error{color:#a3271f}
.claim-form{margin-top:24px;border-top:1px solid #e2e7e4;padding-top:20px}
.claim-form label{display:block;font-weight:600;margin-bottom:6px}
.claim-form input{width:100%;font-size:16px;padding:12px;border:1px solid #cfd6d2;border-radius:8px}
.claim-form .help{color:#576460;font-size:13px;margin:8px 0 0}
.claim-form button{margin-top:14px;padding:12px 20px;border-radius:8px;border:1px solid #14201b;
  background:#14201b;color:#fff;font-size:15px}
@media (prefers-color-scheme:dark){
  .claim{color:#f2f4f3;background:#14201b}
  .claim-form input{background:#1c2723;color:#f2f4f3;border-color:#2c3a34}
  .claim-form button{background:#f2f4f3;color:#14201b;border-color:#f2f4f3}
  .fold .row{border-color:#2c3a34}
}
`;
