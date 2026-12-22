import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadSubscription } from "@/app/_lib/billing/store";
import { checkClaimAccess } from "@/app/_lib/accounts/claim-access";
import { saleHoldOf } from "@/app/_lib/billing/sale-hold";
import {
  CLAIM_PITCH,
  claimHeadline,
  claimSentLine,
  EMAIL_ASK_HELP,
  EMAIL_ASK_LABEL,
  PACK_HELD_LINE,
  PACK_HELD_TITLE,
  parseRetryMinutes,
  SEND_LINK_BUTTON,
  tooManyRequestsLine,
} from "@/app/_lib/accounts/copy";
import { EXPORT_PROFILE, OFFER_EXPORT_SITE } from "@/lib/render/html";
import { TierLadder } from "@/app/control/_components/tier-ladder";
import { requestMagicLinkAction } from "./actions";
import { ResultInView } from "./result-in-view";
import { metadata as notFoundMetadata } from "./not-found";
import { callablePhone, NO_PHONE_CLAIM_LINE } from "@/app/_lib/accounts/phone-gate";

/**
 * /claim/<slug>. Reachable from the preview's owner block (the injection
 * point itself is the designer's, `src/lib/render/html.ts`; this page is
 * what it points to, and stands alone regardless of when that lands) and
 * directly. Shows the site's fold context, the full tier ladder (no tier
 * singled out while PS5 forbids it), the mandated disclosures, and asks for
 * the owner's email.
 *
 * No tier is chosen here: choosing a tier calls `createCheckoutSession`
 * (STATE.md), which needs a signed-in account to attach the subscription to,
 * so the interactive picker lives on `/account` once the magic link has been
 * followed. This page's ladder is informational, the reason to hand over an
 * email, not itself the subscribe step.
 *
 * Gated by the preview share token, `?k=` (security review 2026-09-28, H1;
 * ADR-0008): the page shows a prospect's facts and starts a sign-in, so it
 * admits exactly who the preview admits. An unknown slug, a missing token and
 * a bad, expired or other-slug token are one answer, `notFound()`, the same
 * 404 with the same body. The token rides on to the server action as a bound
 * argument and is verified there again; the preview's claim link carries it
 * (`withClaimToken`, applied where the preview is served).
 */
const CLAIM_METADATA: Metadata = {
  // The token is in this page's address. No Referer leaves with it.
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

/**
 * Issue #502: a link the page below refuses with `notFound()` must resolve the
 * not-found metadata here too, or the browser shows the home page's title and
 * price once it hydrates. Same two refusals, in the same order.
 */
export async function generateMetadata({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ k?: string | string[] }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { k } = await searchParams;
  const access = await checkClaimAccess(slug, typeof k === "string" ? k : null);
  if (!access.ok) return notFoundMetadata;
  const hold = await saleHoldOf(slug);
  return hold.held && (hold.why === "no_site" || hold.why === "no_inputs") ? notFoundMetadata : CLAIM_METADATA;
}

export default async function ClaimPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ sent?: string; error?: string; retry?: string; k?: string | string[] }>;
}) {
  const { slug } = await params;
  const q = await searchParams;
  const token = typeof q.k === "string" ? q.k : null;
  const access = await checkClaimAccess(slug, token);
  if (!access.ok || token === null) notFound();
  // PB1 / PB1a (docs/03, ruling kk23b): the hold, only after the token has
  // verified, so a prober without one still gets the one 404. `pack_held`
  // gets the approved title and line; `no_site` and `no_inputs` keep the 404;
  // `read_failed` gets the approved generic line. No form in any of them.
  const hold = await saleHoldOf(slug);
  if (hold.held) {
    if (hold.why === "no_site" || hold.why === "no_inputs") notFound();
    return hold.why === "pack_held" ? (
      <main className="claim np-container-narrow">
        <style>{HELD_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">{PACK_HELD_TITLE}</h1>
        <p className="np-body">{PACK_HELD_LINE}</p>
      </main>
    ) : (
      <main className="claim np-container-narrow">
        <style>{HELD_CSS}</style>
        <p className="np-eyebrow">CustomerReady</p>
        {errorMessage("read_failed")}
      </main>
    );
  }

  const prospect = access.prospect;
  const subscription = await loadSubscription(slug);
  const facts = prospect.facts;
  const boundAction = requestMagicLinkAction.bind(null, slug, token);
  // Issue #54: a call-only site needs a phone. Without one, no form renders and the page says why.
  const phoneMissing = callablePhone(facts) === null;

  return (
    <main className="claim np-container-narrow">
      <style>{CSS}</style>
      <header>
        <a href="/" className="np-eyebrow">
          CustomerReady
        </a>
        <h1 className="np-h1">{claimHeadline(facts.displayName)}</h1>
        {/* Spec section 2's pitch: three paragraphs, wedge order, ownership
            first. The first paragraph leads, the other two are body weight,
            so the page argues in the order the evidence ranks rather than in
            one undifferentiated block. */}
        <div className="pitch">
          {CLAIM_PITCH.map((paragraph, i) => (
            <p key={paragraph.slice(0, 24)} className={i === 0 ? "np-lead" : "np-body"}>
              {paragraph}
            </p>
          ))}
        </div>
        {/* The export pair, imported from the renderer where it is
            single-sourced. Two sentences, profile first, never merged, and
            no time window anywhere near the site sentence (INV-26). The site
            sentence is the offer-surface switch (INV-26 amendment, sprint
            gg): no domain word until a purchase includes the domain flow. */}
        <div className="exit np-card">
          <p className="np-disclosure">{EXPORT_PROFILE}</p>
          <p className="np-disclosure">{OFFER_EXPORT_SITE}</p>
        </div>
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

      {/* Issue #895: the form sits under the whole ladder, so its action lands here. */}
      <div id="send-link">
        {q.sent || q.error ? <ResultInView target="send-link" at={Date.now()} /> : null}
        {q.sent ? (
          <section className="sent" aria-live="polite">
            <h2 className="np-h3">Check your email</h2>
            {/* INV-28 ruling, sprint gg, item 4: the minutes come from
                MAGIC_LINK_TTL_SECONDS through the composer's helper, and "It
                works once" from the wired magic_link version 2. */}
            <p className="np-body">{claimSentLine()}</p>
          </section>
        ) : null}

        {subscription.ownerEmail && subscription.state !== "none" ? (
          <p className="np-small already">
            This site has already been claimed. If it&apos;s yours, enter the same email to get a
            fresh sign-in link.
          </p>
        ) : null}

        {phoneMissing ? (
          <p className="np-body np-card no-phone" role="status">
            {NO_PHONE_CLAIM_LINE}
          </p>
        ) : (
          <ClaimForm action={boundAction} error={q.error} retry={q.retry} />
        )}
      </div>
    </main>
  );
}

function ClaimForm({
  action,
  error,
  retry,
}: {
  action: (formData: FormData) => void | Promise<void>;
  error: string | undefined;
  retry: string | undefined;
}) {
  return (
    <>
      {errorMessage(error, retry)}

      <form className="claim-form np-card" action={action}>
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
    </>
  );
}

function errorMessage(error: string | undefined, retry?: string) {
  if (!error) return null;
  const text =
    error === "rate_limited"
      ? tooManyRequestsLine(parseRetryMinutes(retry))
      : error === "invalid_email"
      ? "That doesn't look like an email address."
      : error === "email_mismatch"
        ? "This site is already claimed under a different email. If that's a mistake, contact us."
        : error === "unknown_slug"
          ? "There is no site to claim at this link."
          : error === "no_phone"
            ? NO_PHONE_CLAIM_LINE
            : "Something went wrong. Try again.";
  return (
    <p className="np-error" role="alert">
      {text}
    </p>
  );
}

/** The held page's frame, the not-found page's own. */
const HELD_CSS = `.claim{padding:40px 20px 96px}.claim h1{margin:6px 0 14px}`;

// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// The wordmark eyebrow is the only way back to the front house from here,
// so it is drawn in accent (6.5:1 on surface) to read as a link. Needs the
// two-class selector to beat ".np a{color:inherit}".
// Descending emphasis, in wedge order: the ownership paragraph is lead size
// in full-strength ink, the integrity and terms paragraphs are body size and
// muted. Without the colour override the muted lead read as weaker than the
// body paragraphs under it, which inverted the ranking.
const CSS = `
.claim{padding:40px 20px 96px}
.claim header{margin-bottom:24px}
.claim header .np-eyebrow{display:inline-block;text-decoration:none;margin-bottom:8px;color:var(--np-accent)}
.claim h1{margin:6px 0 14px}
.pitch{display:grid;gap:12px;max-width:62ch}
.pitch .np-lead{color:var(--np-ink)}
.pitch .np-body{color:var(--np-ink-muted)}
.exit{margin-top:18px;display:grid;gap:8px;background:var(--np-surface-alt);padding:16px 18px}
.fold{margin:24px 0 20px}
.fold dl{margin:0}
.fold .row{display:flex;gap:12px;padding:8px 0;border-bottom:1px solid var(--np-line)}
.fold .row:last-child{border-bottom:0}
.fold dt{width:120px;color:var(--np-ink-muted);font-weight:600;flex-shrink:0}
.fold dd{margin:0}
.sent{margin-top:24px;padding:16px;border:1.5px solid var(--np-accent);border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.sent h2{margin:0 0 6px}
.already{margin-top:16px}
.claim-form{margin-top:24px}
.no-phone{margin-top:24px;padding:16px 18px;font-weight:700}
`;
