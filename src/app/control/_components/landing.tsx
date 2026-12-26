import type { ReactNode } from "react";
import { preload } from "react-dom";
import { fontHref } from "@/lib/design/fonts/faces";
import { FALLBACK_LOCALS, FALLBACK_METRICS } from "@/lib/design/fonts/fallback";
import { FONT_FILES } from "@/lib/design/fonts/manifest";
import { iconSvg, packIcon } from "@/lib/design/icons";
import { fluid } from "@/lib/design/tokens";
import type { PackId } from "@/lib/industry/packs";
import { US_STATE_LIST } from "@/lib/geo/us-states";
import { tierById } from "@/lib/providers/billing";
import { DOMAIN_IF_WE_REGISTER, EXPORT_PROFILE, OFFER_EXPORT_SITE } from "@/lib/render/html";
import { SAMPLE_LABEL } from "@/lib/schemas/sample";
import { FOUNDATION_PHOTO_SENTENCE } from "@/app/_lib/billing/copy";
import { SAMPLE_CARD_LINK, SAMPLES_HEADING, SAMPLES_PHOTO_NOTE } from "@/app/control/samples/_lib/copy";
import { SampleStrip } from "./sample-strip";
import {
  FAQ_AI,
  FAQ_CALLS,
  FAQ_CANCEL,
  FAQ_DOMAIN,
  FAQ_GOOGLE,
  FAQ_LOCATIONS,
  FAQ_RANKINGS,
  FAQ_TERMS,
  FAQ_TIME,
  formButton,
  formHeading,
  FORM_FINE_PRINT,
  FORM_SENT_HEADING,
  GET_CHECKED,
  GET_HOSTING,
  GET_PAGES,
  GET_PHONE_EVERY_PAGE,
  GET_PHONE_IF_ANY,
  GET_PHOTO_LINK,
  GET_WEBSITE,
  heroButton,
  HERO_EYEBROW,
  HERO_HEADLINE,
  HERO_SUBHEAD,
  heroPriceLine,
  interestAfterSubmit,
  interestBeforeSubmit,
  OWN_PANEL_TITLE,
  PANEL_PROFILE_ROW,
  PANEL_SITE_ROW,
  PRICING_LINE,
  PROOF_OWNERSHIP_CELL,
  RANKINGS_NOTHING_MOVES,
  STEP_AFTER,
  STEP_BUILD,
  STEP_LOOK,
  STEP_PAY_LIVE,
  STEP_PAY_TEST,
  STRIP_CELLS,
  WHAT_YOU_GET_HEADING,
  WILL_NOT_AFTER_DOMAIN,
  WILL_NOT_BEFORE_DOMAIN,
  WILL_NOT_HEADING,
  ASK_HEADING,
  ASK_PRICE,
  CHECKED_HEADING,
  CHECKED_NOTE,
  CHECKED_OFFHOST,
  GET_CHECKED_HOME,
  LISTING_HEADING,
  LISTING_PROFILE,
  listingProfileLine,
  LISTING_SITE,
  TURNS_AWAY,
  TURNS_AWAY_CLOSE,
  TURNS_AWAY_HEADING,
  WHO_HEADING,
  WHO_LEAD_V5,
  WHO_ROWS,
  WHO_ANY_KINDS,
  WHO_ANY_CTA,
  FAQ_CALLS_COUNT,
  GET_QUOTE_FORM,
  HERO_HEADLINE_LEADS,
  HERO_LOOK_FIRST,
  PHONE_CALL_FOLLOWS,
  PHONE_CALL_FOLLOWS_IF_ANY,
  PHONE_HEADING,
  PHONE_LEAD,
  PHONE_QUOTE_FORM,
  PHONE_SPEED,
  PHONE_TEXT,
  REQUESTS_NOT_CALLS,
  REQUESTS_TO_EMAIL,
  REQUESTS_WEEKLY,
  STEP_CHECK,
  STEP_CHECK_HELD,
  STEP_LIVE_TITLE,
  WILL_NOT_SELL_REQUESTS,
  FOUNDER_HEADING,
  FOUNDER_INTRO,
  FOUNDER_SIGNATURE,
  SAMPLES_INTRO_V5,
  PHONE_BUTTONS_LABEL,
  QUOTE_FORM_LABEL,
  REQUESTS_HEADING,
  REQUEST_STEPS,
  OWN_REQUESTS_ROW,
  LISTING_EYEBROW,
} from "./landing-copy";
import { LANDING_PROOF_RUN, offHostRow, proofDateLabel, speedFigure, speedRow } from "./landing-proof";
import { FEATURE_CONDITIONS } from "@/app/_lib/billing/copy";
import { liveCheckoutWouldOpen, photoLinkShips, type LandingState } from "./landing-conditions";
import { HERO_SAMPLE_SLUG, heroShotAlt, sampleAddress, thumbnailAlt, type SampleShot } from "./sample-shots";
import { START_FORM_LIVE, WAITLIST_HREF } from "@/app/_lib/intake/flag";
import { TRADE_PAGES } from "./trade-pages-copy";
import { TierLadder } from "./tier-ladder";
import { PricingCompare } from "./pricing-compare";
import { MAIN_ID, minifyCss, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

/** The words in the "Who we build for" rows that have a trade page of their own. The row's text is unchanged. */
const WHO_LINKS: readonly (readonly [string, string])[] = [
  ["Plumbing", TRADE_PAGES.plumbers.path],
  ["emergency heating and cooling", TRADE_PAGES.hvac.path],
  ["Roofing", TRADE_PAGES.roofers.path],
];

function linkedKinds(kinds: string): ReactNode[] {
  return kinds.split(new RegExp(`(${WHO_LINKS.map(([words]) => words).join("|")})`)).map((part) => {
    const href = WHO_LINKS.find(([words]) => words === part)?.[1];
    return href ? (
      <a key={part} href={href}>
        {part}
      </a>
    ) : (
      part
    );
  });
}

/**
 * The control host's landing page, v6 (docs/copy-funnel-spec.md section 15,
 * docs/design/landing-v6-visuals.md), built only from lines pinned in docs/03
 * (kk3, kk4, kk10, ll1 and "Ruling 2026-10-01 (sprint mm1)") plus the
 * constants those rulings name. Every word comes from `./landing-copy` or an
 * approved constant; this file adds none. A pure view of `LandingState`, so
 * `../page.test.ts` renders every coupling branch.
 *
 * The 19 bands of 15.2, in order: header, hero, proof strip, sample sites
 * (gated), on a phone, who we build for, how it works, what you get, the
 * request path (gated), what we never own, checked before you see it, the
 * listing, pricing, what we will not do, who is behind it, questions to ask,
 * questions, the form, footer. A gated band is code that renders nothing
 * while its flag is false, never an empty frame or a "Coming" placeholder.
 *
 * Every drawing beside a claim sits in one container, `.lp-draw`, which the
 * office's W1 extension holds to no text node, no image, no svg text, and
 * `aria-hidden` (mm1, question 3). The hero wireframe keeps its own stricter
 * kk5 W1 (`.hero-art`: no svg at all). The only images that may ever render
 * besides the logo are sample shots, under FX2 and MM1-F2, and none exists
 * yet.
 *
 * Server Component, no client JavaScript: the questions are native
 * `<details>`, the sample row is CSS scroll-snap, and every button is a
 * fragment link or a form post.
 */
export function Landing({ state }: { state: LandingState }) {
  // The display face is the largest text on the first screen, so it is the
  // one file worth a preload (the same rule fonts/faces.ts fontPreload keeps
  // for a tenant page). React hoists this into <head>.
  if (DISPLAY_FACE) preload(fontHref(DISPLAY_FACE), { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  const foundation = tierById("foundation");
  const photo = photoLinkShips(state.photoLinks);
  const pay = liveCheckoutWouldOpen(state.gate, state.stripeCheckoutBuilt) ? STEP_PAY_LIVE : STEP_PAY_TEST;
  const [priceLead, priceRest] = splitFirst(heroPriceLine(foundation.priceUsd));
  // Issue #131, Path A: live billing has the pricing pill at "For sale now", so
  // the hero, the cards and the request band leave the waitlist words behind.
  // The buttons still land on #get-started (WAITLIST_HREF) until /start opens.
  const billingLive = state.gate === "live";

  // MM1-F2: shots exist only from the gallery flip on. FX2: the hero shows
  // one named sample; the row shows every shot, each with its own label.
  const shots = state.samplesGallery ? state.sampleShots : [];
  const heroShot = shots.find((s) => s.slug === HERO_SAMPLE_SLUG) ?? null;

  // 14.7: the phone line moved to the phone band and is not printed twice; V5-D1 only where requests reach the owner.
  const deliverables: { icon: CardDrawingKind; text: string }[] = [
    { icon: "site", text: GET_WEBSITE },
    ...(state.pageSetConfirmed ? [{ icon: "pages" as const, text: GET_PAGES }] : []),
    // K3-D4 while every page is checked; growth's home-page line, true today, in its place until then (kk4).
    { icon: "check" as const, text: state.qaEveryPageConfirmed ? GET_CHECKED : GET_CHECKED_HOME },
    { icon: "lock", text: GET_HOSTING },
    ...(photo ? [{ icon: "camera" as const, text: GET_PHOTO_LINK }] : []),
    ...(state.leadsReachOwner ? [{ icon: "form" as const, text: GET_QUOTE_FORM }] : []),
  ];

  // 14.6: step 3 while the confirm step gates checkout; the last step becomes V5-W5's under LEADS_REACH_OWNER.
  // V5-W6 is refused, and STEP_AFTER.stays leaves only with the domain-flow commit, which LEADS_REACH_OWNER needs.
  const lastStep: Step = state.leadsReachOwner
    ? {
        title: STEP_LIVE_TITLE,
        draw: "live",
        body: [
          REQUESTS_TO_EMAIL,
          ...(state.leadCountLive ? [REQUESTS_WEEKLY, REQUESTS_NOT_CALLS] : []),
          ...(photo ? [FOUNDATION_PHOTO_SENTENCE] : []),
        ],
      }
    : {
        title: STEP_AFTER.title,
        draw: "after",
        body: [STEP_AFTER.stays, ...(photo ? [FOUNDATION_PHOTO_SENTENCE] : [])],
      };
  const steps: Step[] = [
    { title: STEP_BUILD.title, draw: "build", body: [STEP_BUILD.body] },
    { title: STEP_LOOK.title, draw: "look", body: [STEP_LOOK.body] },
    ...(state.factConfirmStep
      ? [{ title: STEP_CHECK.title, draw: "check" as const, body: [STEP_CHECK.before, STEP_CHECK.wrong, STEP_CHECK_HELD] }]
      : []),
    { title: pay.title, draw: "pay", body: [pay.body] },
    lastStep,
  ];

  // V5-N1 only under LEAD_CAPTURE_LIVE, which needs ADR-0028 LF7's fence and its proof.
  const willNot = [
    ...WILL_NOT_BEFORE_DOMAIN.filter((line) => line !== WILL_NOT_BEFORE_DOMAIN[2]),
    ...WILL_NOT_AFTER_DOMAIN.filter((line) => line !== WILL_NOT_AFTER_DOMAIN[0]),
    ...(state.leadCaptureLive ? [WILL_NOT_SELL_REQUESTS] : []),
  ];

  const questions: { q: string; a: ReactNode }[] = [
    { q: FAQ_GOOGLE.q, a: <p>{FAQ_GOOGLE.a}</p> },
    {
      q: FAQ_CALLS.q,
      // K3-Q2 word for word; V5-Q2 after it only where the count is real and reaches the owner.
      a: (
        <>
          <p>{FAQ_CALLS.a}</p>
          {state.leadCountLive && state.leadsReachOwner ? <p>{FAQ_CALLS_COUNT}</p> : null}
        </>
      ),
    },
    ...(state.qaEveryPageConfirmed ? [{ q: FAQ_AI.q, a: <p>{FAQ_AI.a}</p> }] : []),
    { q: FAQ_DOMAIN.q, a: <p>{`${DOMAIN_IF_WE_REGISTER} ${FAQ_DOMAIN.rest}`}</p> },
    {
      q: FAQ_CANCEL.q,
      // Answer 5: three paragraphs, profile first, never merged.
      a: (
        <>
          <p>{FAQ_CANCEL.a}</p>
          {state.profileManagement ? <p className="qa-exit">{EXPORT_PROFILE}</p> : null}
          <p className="qa-exit">{OFFER_EXPORT_SITE}</p>
        </>
      ),
    },
    {
      q: FAQ_RANKINGS.q,
      a: (
        <>
          <p>{`${FAQ_RANKINGS.before} ${RANKINGS_NOTHING_MOVES} ${FAQ_RANKINGS.after}`}</p>
        </>
      ),
    },
    { q: FAQ_TIME.q, a: <p>{state.inbox ? FAQ_TIME.withAddress : FAQ_TIME.checkFacts}</p> },
    { q: FAQ_LOCATIONS.q, a: <p>{FAQ_LOCATIONS.a}</p> },
    ...(state.privacyPage && state.termsPage ? [{ q: FAQ_TERMS.q, a: <p>{FAQ_TERMS.a}</p> }] : []),
  ];

  return (
    <>
      {/* The stylesheets come first, before the header. They used to close
          the fragment, after the footer, so a cold streamed load could paint
          the header with the logo at its intrinsic 640px and then pull
          `<main>` up when the rules arrived: the 0.115 CLS on `<main>` in the
          live qa run (out/qa-live/lh-1.json). */}
      <style>{LANDING_FONT_CSS}</style>
      <style>{SITE_CHROME_CSS}</style>
      <style>{LANDING_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />

      <main className="lp" id={MAIN_ID}>
        {/* Band 2, the hero (15.4). Today the art is the text-free wireframe
            with the signal rings at its call bar (landing-system 3.7, 3.8).
            Under the gallery flip, FX2's one sample shot takes its place, and
            the rings go with the wireframe (MM1-F1: never beside a sample).
            The ownership panel left the hero for band 10 (mm1, question 1). */}
        <section className={heroShot ? "np-section hero hero-has-shot" : "np-section hero"}>
          <div className="np-container hero-grid">
            <div className="hero-words">
              <p className="np-eyebrow hero-eyebrow">{HERO_EYEBROW}</p>
              <h1 className="np-display">{state.leadsReachOwner ? HERO_HEADLINE_LEADS : HERO_HEADLINE}</h1>
              <p className="np-lead hero-sub">{firstSentence(HERO_SUBHEAD)}</p>
              <div className="hero-ask">
                <a className="np-btn np-btn-primary hero-cta" href={WAITLIST_HREF}>
                  {heroButton(billingLive)}
                </a>
                <p className="hero-look">{HERO_LOOK_FIRST}</p>
                <p className="hero-price">
                  <span className="hero-price-lead">{priceLead}</span> <span>{priceRest}</span>
                </p>
              </div>
              {/* Issue #26: the gallery link, under SAMPLES_GALLERY_APPROVED only, shots or not. */}
              {state.samplesGallery ? (
                <p className="hero-samples">
                  <a href="/samples">{SAMPLES_HEADING}</a>
                </p>
              ) : null}
            </div>
            <div className="hero-visual">{heroShot ? <HeroShot shot={heroShot} /> : <HeroArt />}</div>
          </div>
        </section>

        {/* Band 3, the proof strip (8.3, kept). */}
        <section className="np-section on-ink tight strip">
          <div className="np-container">
            <ul className="stats">
              <li className="stat-lead">
                <p className="np-h2 stat-figure">{PROOF_OWNERSHIP_CELL.figure}</p>
                <p className="np-small stat-caption">{PROOF_OWNERSHIP_CELL.caption}</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">{STRIP_CELLS.noCall.figure}</p>
                <p className="np-small stat-caption">{STRIP_CELLS.noCall.caption}</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">${foundation.priceUsd}/mo</p>
                <p className="np-small stat-caption">{STRIP_CELLS.priceCaption}</p>
              </li>
            </ul>
          </div>
        </section>

        {/* Band 4, sample sites (15.6), under SAMPLES_GALLERY_APPROVED and only with shots (MM1-F2). */}
        {shots.length > 0 ? <SampleRow shots={shots} /> : null}

        {/* Band 5 (15.7). */}
        <OnAPhone state={state} wireFull={heroShot !== null} />

        {/* Band 6 (15.8). */}
        <WhoWeBuildFor />

        {/* Band 7: 8.5 steps 1 and 2, V5-W1 to W4 under the confirm step, the
            pay step by the live gate, then after you pay; a drawing per step. */}
        <section className="np-section" id="how-it-works">
          <div className="np-container">
            <h2 className="np-h1 sec-title">How it works</h2>
            <ol className="how-steps">
              {steps.map((s, i) => (
                <li key={s.title} className="how-step">
                  <span className="np-step-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <h3 className="np-h3">{s.title}</h3>
                  {s.body.map((b) => (
                    <p key={b} className="how-body">
                      {b}
                    </p>
                  ))}
                  <StepDrawing kind={s.draw} />
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Band 8 (12.5). The ladder lines render here and again above the
            cards, on purpose (approved). A drawing per card; none for a Coming
            item, which never renders here. */}
        <section className="np-section tone-alt" id="what-you-get">
          <div className="np-container">
            <h2 className="np-h1 sec-title">{WHAT_YOU_GET_HEADING}</h2>
            <ul className="get-grid">
              {deliverables.map((d) => {
                const [lead, rest] = splitFirst(d.text);
                return (
                  <li key={d.text} className="get-card">
                    <CardDrawing kind={d.icon} />
                    <p className="get-lead">{lead}</p>
                    {rest ? <p className="get-rest">{rest}</p> : null}
                  </li>
                );
              })}
            </ul>
          </div>
        </section>

        {/* Band 9 (15.9), only under LEADS_REACH_OWNER. */}
        {state.leadsReachOwner ? <RequestPath countLive={state.leadCountLive} /> : null}

        {/* Band 10 (15.10): the ownership panel, moved out of the hero. */}
        <WhatWeNeverOwn requestsRow={state.leadsReachOwner && state.termsPage} alt={state.leadsReachOwner} />

        {/* Band 11 (14.10). */}
        <CheckedBeforeYouSee />

        {/* Band 12 (13.4, kept), with V6-L1 over it. */}
        <ListingAndSite profileChanges={(state.conditions ?? FEATURE_CONDITIONS).gbp_profile_changes} />

        {/* Band 13 (12.7): the one line above the ladder, then the ladder as approved. */}
        <section className="np-section tone-alt" id="pricing">
          <div className="np-container">
            <div className="sec-head">
              <h2 className="np-h1 sec-title">Pricing</h2>
              <p className="np-lead sec-lead">{PRICING_LINE}</p>
            </div>
            <TierLadder anchorTo={WAITLIST_HREF} gate={state.gate} compact conditions={state.conditions} />
            <PricingCompare gate={state.gate} conditions={state.conditions} />
          </div>
        </section>

        {/* Band 14 (12.8). */}
        <section className="np-section" id="will-not">
          <div className="np-container">
            <h2 className="np-h1 sec-title">{WILL_NOT_HEADING}</h2>
            <ul className="will-not">
              {willNot.map((line) => (
                <li key={line}>
                  <Icon name="no" />
                  <p>{line}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Band 15 (12.9, version A), moved before the Ask band (15.2). */}
        <FounderNote />

        {/* Band 16 (13.6), never next to the ladder or the cards (8.4): two
            bands sit between them. */}
        <AskAnyone />

        {/* Band 17 (12.10), as an accordion with no script. */}
        <section className="np-section tone-alt" id="questions">
          <div className="np-container faq-grid">
            <h2 className="np-h1 sec-title">Questions</h2>
            <div className="faq">
              {questions.map((item) => (
                <details key={item.q} className="faq-item">
                  <summary>
                    <span className="faq-q">{item.q}</span>
                  </summary>
                  <div className="faq-a">{item.a}</div>
                </details>
              ))}
            </div>
          </div>
        </section>

        {/* Band 18 (12.11 version T). `/api/interest` redirects to `/?sent=1#get-started`.
            Issue #39: once START_FORM_LIVE is on, the waitlist form is retired and
            this band links to /start (and /api/interest answers 410). */}
        <section className="np-section on-ink" id="get-started">
          <div className="np-container ask-grid">
            {START_FORM_LIVE ? <StartLink /> : state.sent ? <InterestSent billingLive={billingLive} /> : <InterestForm privacyLink={state.privacyPage} billingLive={billingLive} />}
          </div>
        </section>
      </main>

      <SiteFooter
        inbox={state.inbox}
        dbaFiled={state.dbaFiled}
        flags={{ samples: state.samplesGallery, terms: state.termsPage, privacy: state.privacyPage }}
      />
    </>
  );
}

type Step = { title: string; draw: StepDrawingKind; body: string[] };

function InterestForm({ privacyLink, billingLive }: { privacyLink: boolean; billingLive: boolean }) {
  const heading = formHeading(billingLive);
  return (
    <>
      <div className="ask">
        <p className="np-eyebrow">Get started</p>
        <h2 className="np-h1">{heading}</h2>
        <p className="np-lead">{interestBeforeSubmit(billingLive)}</p>
      </div>

      {/* No placeholder (12.11, approved): the label says what goes in. */}
      <form className="interest-form" action="/api/interest" method="post">
        <div className="np-field">
          <label htmlFor="businessName">Business name</label>
          <input id="businessName" name="businessName" type="text" required className="np-input" />
        </div>
        <div className="np-field">
          <label htmlFor="email">Email address</label>
          <input id="email" name="email" type="email" required className="np-input" />
        </div>
        <div className="np-field">
          <label htmlFor="city">City (optional)</label>
          <input id="city" name="city" type="text" className="np-input" />
        </div>
        <div className="np-field">
          <label htmlFor="state">State</label>
          <select id="state" name="state" required className="np-input" defaultValue="" autoComplete="address-level1">
            <option value="" disabled>
              Pick one
            </option>
            {US_STATE_LIST.map((s) => (
              <option key={s.code} value={s.code}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <button type="submit" className="np-btn np-btn-on-ink np-btn-block">
          {formButton(billingLive)}
        </button>
        <p className="np-small fine">{FORM_FINE_PRINT}</p>
        {/* R1's privacy link, beside the button, once the page may serve. */}
        {privacyLink ? (
          <p className="np-small fine">
            <a href="/privacy">Privacy</a>
          </p>
        ) : null}
      </form>
    </>
  );
}

/**
 * Issue #39: the band once /start is live, when WAITLIST_HREF is /start. No
 * new words: the form's own heading, button and fine print, and the start
 * form's heading as the lead, so nothing here needs a fresh copy review.
 */
function StartLink() {
  const heading = formHeading(false, true);
  return (
    <div className="ask">
      <p className="np-eyebrow">Get started</p>
      <h2 className="np-h1">{heading}</h2>
      <p>
        <a className="np-btn np-btn-on-ink" href={WAITLIST_HREF}>
          {formButton(false, true)}
        </a>
      </p>
      <p className="np-small fine">{FORM_FINE_PRINT}</p>
    </div>
  );
}

/** `?sent=1`: K3-F4 over the office's after-submit line. The "Questions?" line waits on Brendan's address. */
function InterestSent({ billingLive }: { billingLive: boolean }) {
  return (
    <div className="interest-sent" role="status">
      <p className="np-eyebrow">Sent</p>
      <h2 className="np-h1">{FORM_SENT_HEADING}</h2>
      <p className="np-lead">{interestAfterSubmit(billingLive)}</p>
    </div>
  );
}

/** The first sentence of an approved constant, derived, never retyped. */
export function firstSentence(text: string): string {
  const [first] = splitFirst(text);
  return first;
}

/** Splits at the first sentence end. Presentation only: the words are unchanged and in order. */
function splitFirst(text: string): [string, string] {
  const i = text.indexOf(". ");
  return i < 0 ? [text, ""] : [text.slice(0, i + 1), text.slice(i + 2)];
}

type IconName = "site" | "pages" | "phone" | "check" | "lock" | "camera" | "globe" | "pin" | "link" | "no" | "text" | "form" | "mail" | "download";

/** Decorative line icons, 24px grid, stroke only, hidden from assistive tech. */
function Icon({ name }: { name: IconName }) {
  return (
    <svg className={`ico ico-${name}`} viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      {ICON_PATHS[name]}
    </svg>
  );
}

const ICON_PATHS: Record<IconName, ReactNode> = {
  site: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M3 8.5h18M7 12.5h6M7 16h10" />
    </>
  ),
  pages: <path d="M8 3h9a2 2 0 0 1 2 2v12M5 7h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z" />,
  phone: (
    <path d="M6.5 3.5h3l1.5 4-2 1.5a11 11 0 0 0 6 6l1.5-2 4 1.5v3a2 2 0 0 1-2 2A16.5 16.5 0 0 1 4.5 5.5a2 2 0 0 1 2-2z" />
  ),
  check: <path d="M4 12.5l5 5L20 6.5" />,
  lock: (
    <>
      <rect x="4.5" y="10.5" width="15" height="10" rx="2" />
      <path d="M8 10.5V7.5a4 4 0 0 1 8 0v3M12 14.5v2.5" />
    </>
  ),
  camera: (
    <>
      <path d="M4 8h3l1.5-2.5h7L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  globe: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s-6.5-6-6.5-11a6.5 6.5 0 0 1 13 0c0 5-6.5 11-6.5 11z" />
      <circle cx="12" cy="10" r="2.5" />
    </>
  ),
  link: <path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" />,
  no: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M5.6 5.6l12.8 12.8" />
    </>
  ),
  // The Text pill's glyph: an empty outline, no dots, no lines inside (mm1, question 2).
  text: <path d="M4.5 5.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" />,
  form: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h4" />
    </>
  ),
  // Closed: no unread dot, no badge, no count (15.9).
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="M3.5 7l8.5 6 8.5-6" />
    </>
  ),
  download: <path d="M12 4.5v11M7.5 11l4.5 4.5 4.5-4.5M5 19.5h14" />,
};

/* -------------------------------------------------------------------------- */
/* The drawings: one container, `.lp-draw`, under W1 to W3 (mm1, question 3)  */
/* -------------------------------------------------------------------------- */

/**
 * Every v6 drawing outside the hero wireframe renders through this one
 * container: a `div` with the `lp-draw` class, `aria-hidden`. Inside, only
 * empty elements, CSS and the stroke glyphs above: no text node, no image, no
 * svg text, no label (`../page.test.ts` holds each, in every branch). The ll1
 * motif bar applies too: no person, notification, badge, unread dot, time,
 * number, star, calendar, booked tick or motion. A word, a number or a raster
 * capture inside one makes it a product shot, and FX2 applies (kk5 W3).
 */
function Draw({ kind, children }: { kind: string; children: ReactNode }) {
  return (
    <div className={`lp-draw d-${kind}`} aria-hidden="true">
      {children}
    </div>
  );
}

/** Band 5, column 1: the lower part of a phone screen, scrolled, with the Call pill and the empty Text pill at the thumb. */
function PhoneDrawing({ full }: { full: boolean }) {
  return (
    <Draw kind={full ? "phone d-phone-full" : "phone"}>
      <div className="dp-frame">
        <div className="dp-screen">
          <i className="dp-h2" />
          <i className="dp-l" />
          <div className="dp-rows">
            <span>
              <b />
              <i />
            </span>
            <span>
              <b />
              <i />
            </span>
            <span>
              <b />
              <i />
            </span>
          </div>
          <i className="dp-panel" />
          <div className="dp-bar">
            <span className="dp-call">
              <Icon name="phone" />
              <i />
            </span>
            <span className="dp-text">
              <Icon name="text" />
            </span>
          </div>
        </div>
      </div>
    </Draw>
  );
}

/** Band 5, column 2, and band 9, step 1: the form as an outline, three fields and a button bar, no label (C3). */
function FormDrawing({ small = false }: { small?: boolean }) {
  return (
    <Draw kind={small ? "form d-form-s" : "form"}>
      <div className="df-card">
        <i />
        <i />
        <i className="df-tall" />
        <b />
      </div>
    </Draw>
  );
}

/** Band 6: one fragment per pack, the must-have its row names, drawn as an empty piece of a page (15.8). */
function WhoDrawing({ pack }: { pack: PackId }) {
  switch (pack) {
    case "trades_emergency":
      // A week of day blocks, some filled: when you answer. No hours, no "24/7", no clock.
      return (
        <Draw kind="week">
          {[1, 1, 1, 1, 1, 0, 0].map((on, i) => (on ? <b key={i} /> : <i key={i} />))}
        </Draw>
      );
    case "trades_replacement":
      // Three empty price rows and the licence line. No digits, no dollar signs.
      return (
        <Draw kind="prices">
          {[0, 1, 2].map((i) => (
            <span key={i}>
              <i />
              <b />
            </span>
          ))}
          <i className="d-lic" />
        </Draw>
      );
    case "auto_marine":
      // A short receipt for the diagnostic fee and two empty warranty rows. No digits, no shield.
      return (
        <Draw kind="receipt">
          <span className="dr-slip">
            <i />
            <i />
            <b />
          </span>
          <span className="dr-rows">
            <i />
            <i />
          </span>
        </Draw>
      );
    case "showroom_retail":
      // A week grid for hours and four blank tiles for brands. No logos, no letters.
      return (
        <Draw kind="hours">
          <span className="dh-week">
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <i key={i} />
            ))}
          </span>
          <span className="dh-tiles">
            {[0, 1, 2, 3].map((i) => (
              <b key={i} />
            ))}
          </span>
        </Draw>
      );
    default:
      // Two circle-free person cards and a fee table. No face, no silhouette, no digits.
      return (
        <Draw kind="people">
          <span className="dpp-cards">
            {[0, 1].map((i) => (
              <span key={i}>
                <b />
                <i />
                <i />
              </span>
            ))}
          </span>
          <span className="dpp-fees">
            <i />
            <i />
            <i />
          </span>
        </Draw>
      );
  }
}

type StepDrawingKind = "build" | "look" | "check" | "pay" | "after" | "live";

/** Band 7: a small drawing per step (15.1, 5.5). */
function StepDrawing({ kind }: { kind: StepDrawingKind }) {
  switch (kind) {
    case "build":
      // A page being laid out.
      return (
        <Draw kind="step d-s-build">
          <span className="ds-page">
            <b />
            <i />
            <i />
            <i />
          </span>
        </Draw>
      );
    case "look":
      // A browser frame with an empty address pill: the private link.
      return (
        <Draw kind="step d-s-look">
          <span className="ds-browser">
            <span className="ds-addr">
              <Icon name="lock" />
              <i />
            </span>
            <i />
            <i />
          </span>
        </Draw>
      );
    case "check":
      // A list of facts, each with an empty box beside it.
      return (
        <Draw kind="step d-s-check">
          {[0, 1, 2].map((i) => (
            <span key={i}>
              <b />
              <i />
            </span>
          ))}
        </Draw>
      );
    case "pay":
      // Three plan cards, none raised above the others (PS5).
      return (
        <Draw kind="step d-s-pay">
          {[0, 1, 2].map((i) => (
            <span key={i}>
              <i />
              <b />
            </span>
          ))}
        </Draw>
      );
    case "live":
      // Requests come to you: a closed envelope.
      return (
        <Draw kind="step d-s-glyph">
          <Icon name="mail" />
        </Draw>
      );
    default:
      // After you pay: the page, and the link.
      return (
        <Draw kind="step d-s-glyph">
          <Icon name="link" />
        </Draw>
      );
  }
}

type CardDrawingKind = "site" | "pages" | "check" | "lock" | "camera" | "form";

/** Band 8: a drawing per card, built round the card's glyph. Under 640px only the glyph tile shows. */
function CardDrawing({ kind }: { kind: CardDrawingKind }) {
  return (
    <Draw kind={`card d-c-${kind}`}>
      <span className="dc-art">
        <i />
        <i />
        <i />
      </span>
      <span className="dc-tile">
        <Icon name={kind} />
      </span>
    </Draw>
  );
}

/* -------------------------------------------------------------------------- */
/* Bands                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * FX2, under the gallery flip: one sample, a laptop frame and a phone frame,
 * `SAMPLE_LABEL` as the figure's caption directly under them. The bar's host
 * is the control host's own (MM1-F3). No rings (MM1-F1). C1: the phone sits
 * over the laptop's lower corner, never its top bar, and nothing covers the
 * caption.
 */
function HeroShot({ shot }: { shot: SampleShot }) {
  return (
    <figure className="shot">
      <div className="shot-laptop">
        <div className="shot-chrome" aria-hidden="true">
          <i />
          <i />
          <i />
          <span className="shot-addr">{sampleAddress(shot.slug)}</span>
        </div>
        <img
          src={shot.laptop.w640}
          srcSet={`${shot.laptop.w640} 640w, ${shot.laptop.w1280} 1280w`}
          sizes="(max-width: 900px) calc(100vw - 48px), 560px"
          width={1280}
          height={800}
          alt={heroShotAlt(shot.trade)}
          fetchPriority="high"
          decoding="async"
        />
      </div>
      <div className="shot-phone" aria-hidden="true">
        <img
          src={shot.phone.w240}
          srcSet={`${shot.phone.w240} 240w, ${shot.phone.w390} 390w`}
          sizes="(max-width: 640px) 112px, 168px"
          width={390}
          height={844}
          alt=""
          decoding="async"
        />
      </div>
      <figcaption className="shot-caption">{SAMPLE_LABEL}</figcaption>
    </figure>
  );
}

/** Band 4: a row of cards, CSS scroll-snap, each with the SG4(c) label and alt. No arrows, no autoplay, no count. */
function SampleRow({ shots }: { shots: readonly SampleShot[] }) {
  return (
    <section className="np-section tone-alt" id="samples">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{SAMPLES_HEADING}</h2>
          <p className="np-lead sec-lead">{SAMPLES_INTRO_V5}</p>
          {/* Issue #378: the thumbnails show the samples' stock hero photos, so the home row says so, as /samples does. */}
          <p className="smp-photo-note">{SAMPLES_PHOTO_NOTE}</p>
        </div>
        <SampleStrip>
          {shots.map((s) => (
            <li key={s.slug}>
              <a className="smp-card" href={`/samples/${s.slug}`}>
                <span className="smp-thumb">
                  <img src={s.laptop.w640} width={640} height={400} loading="lazy" decoding="async" alt={thumbnailAlt(s.trade)} />
                </span>
                <span className="np-eyebrow smp-trade">{s.trade}</span>
                <span className="smp-name">{s.name}</span>
                <span className="smp-label">{SAMPLE_LABEL}</span>
                <span className="smp-go">{SAMPLE_CARD_LINK}</span>
              </a>
            </li>
          ))}
        </SampleStrip>
        <p className="smp-all">
          <a href="/samples">{SAMPLES_HEADING}</a>
        </p>
      </div>
    </section>
  );
}

/**
 * Band 5 (15.7): columns, each a drawing, a label and its rows. Column 1 now:
 * V6-C1 with K3-D3 (or its fallback), V5-P3 (or P3b) and V5-P4 directly under
 * it. Column 2 only under `LEADS_REACH_OWNER`, never empty or "Coming".
 * Column 3 the measured figures, exactly as before (C1, C2, KK8-R1), with no
 * label: the figures label themselves. V5-P7 to P9 moved to band 9.
 */
function OnAPhone({ state, wireFull }: { state: LandingState; wireFull: boolean }) {
  const speed = speedRow();
  const offHost = offHostRow();
  const callRows = [
    state.phoneEveryPageConfirmed ? GET_PHONE_EVERY_PAGE : GET_PHONE_IF_ANY,
    state.phoneEveryPageConfirmed ? PHONE_CALL_FOLLOWS : PHONE_CALL_FOLLOWS_IF_ANY,
    PHONE_TEXT,
  ];
  const figures = speed !== null || offHost;
  const cols = 1 + (state.leadsReachOwner ? 1 : 0) + (figures ? 1 : 0);
  return (
    <section className="np-section" id="on-a-phone">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{PHONE_HEADING}</h2>
          <p className="np-lead sec-lead">{PHONE_LEAD}</p>
        </div>
        <div className={`ph-cols ph-cols-${cols}`}>
          <div className="ph-col">
            <PhoneDrawing full={wireFull} />
            {/* Issue #53: the tap-to-call row left the pricing table, so this column no longer carries its tag. */}
            <p className="np-eyebrow ph-label">{PHONE_BUTTONS_LABEL}</p>
            <ul className="ph-rows">
              {callRows.map((t) => (
                <li key={t}>
                  <p>{t}</p>
                </li>
              ))}
            </ul>
          </div>
          {state.leadsReachOwner ? (
            <div className="ph-col">
              <FormDrawing />
              <p className="np-eyebrow ph-label">{QUOTE_FORM_LABEL}</p>
              <ul className="ph-rows">
                <li>
                  <p>{PHONE_QUOTE_FORM}</p>
                </li>
              </ul>
            </div>
          ) : null}
          {figures ? (
            <div className="chk-proof">
              <ul className="chk-rows">
                {speed ? (
                  <li className="chk-row">
                    <p className="chk-figure">{speedFigure(speed)}</p>
                    <p className="chk-caption">{PHONE_SPEED}</p>
                  </li>
                ) : null}
                {offHost ? (
                  <li className="chk-row">
                    <p className="chk-figure">0</p>
                    <p className="chk-caption">{CHECKED_OFFHOST}</p>
                  </li>
                ) : null}
              </ul>
              {LANDING_PROOF_RUN ? (
                <div className="chk-note">
                  <p>{CHECKED_NOTE}</p>
                  <p>
                    <time dateTime={LANDING_PROOF_RUN.date}>{proofDateLabel(LANDING_PROOF_RUN.date)}</time>
                  </p>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** 13.2's rows in order, the pack each names. Its icon is the pack's own mark from the trade icon set. */
const WHO_PACKS: readonly PackId[] = ["trades_emergency", "trades_replacement", "auto_marine"];

function PackIcon({ pack }: { pack: PackId }) {
  // The same inline SVG a tenant site draws: aria-hidden, focusable false, no text. A band 6 drawing like the rest.
  return <div className="lp-draw tile" aria-hidden="true" dangerouslySetInnerHTML={{ __html: iconSvg(packIcon(pack)) }} />;
}

/**
 * Band 6 (15.8): three example cards (issue #218: only trades `/start`
 * accepts), each with its pack icon and a text-free fragment of its
 * must-have, then a fourth card for any other local business, linking to
 * `/start` (issue #240). One row at desktop.
 */
function WhoWeBuildFor() {
  return (
    <section className="np-section tone-alt" id="who-we-build-for">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{WHO_HEADING}</h2>
          <p className="np-lead sec-lead">{WHO_LEAD_V5}</p>
        </div>
        <ul className="who-grid">
          {WHO_ROWS.map((row, i) => {
            const pack = WHO_PACKS[i] as PackId;
            return (
              <li key={row.kinds} className="who-card">
                <PackIcon pack={pack} />
                <p className="who-kinds">{linkedKinds(row.kinds)}</p>
                <p className="who-site">{row.site}</p>
                <WhoDrawing pack={pack} />
              </li>
            );
          })}
          <li className="who-card who-any">
            <div className="lp-draw tile" aria-hidden="true" dangerouslySetInnerHTML={{ __html: iconSvg("tag") }} />
            <p className="who-any-kinds">{WHO_ANY_KINDS}</p>
            <p className="who-any-cta">
              <a className="np-btn np-btn-primary" href={WAITLIST_HREF}>
                {WHO_ANY_CTA}
              </a>
            </p>
          </li>
        </ul>
      </div>
    </section>
  );
}

/**
 * Band 9 (15.9), only under `LEADS_REACH_OWNER`: a request's path, five steps
 * on one drawn line, stopping at the owner's inbox and account. Step 4 adds
 * V5-P8 and P9 only under `LEAD_COUNT_LIVE` too.
 */
function RequestPath({ countLive }: { countLive: boolean }) {
  const steps: { title: string; body: string[]; draw: ReactNode }[] = [
    { title: REQUEST_STEPS.fill, body: [], draw: <FormDrawing small /> },
    {
      title: REQUEST_STEPS.see.title,
      body: [REQUEST_STEPS.see.landed, REQUEST_STEPS.see.urgent],
      draw: (
        <Draw kind="req d-r-page">
          <i />
          <i />
          <span className="dr-pill">
            <Icon name="phone" />
          </span>
        </Draw>
      ),
    },
    {
      title: REQUESTS_TO_EMAIL,
      body: [REQUEST_STEPS.reply],
      draw: (
        <Draw kind="req d-r-glyph">
          <Icon name="mail" />
        </Draw>
      ),
    },
    {
      title: REQUEST_STEPS.account.title,
      body: [REQUEST_STEPS.account.list, ...(countLive ? [REQUESTS_WEEKLY, REQUESTS_NOT_CALLS] : [])],
      draw: (
        <Draw kind="req d-r-list">
          <i />
          <i />
          <i />
          <Icon name="download" />
        </Draw>
      ),
    },
    {
      title: REQUEST_STEPS.you.title,
      body: [REQUEST_STEPS.you.never],
      draw: (
        <Draw kind="req d-r-glyph">
          <Icon name="phone" />
          <Icon name="mail" />
        </Draw>
      ),
    },
  ];
  return (
    <section className="np-section" id="requests">
      <div className="np-container req-grid">
        <h2 className="np-h1 sec-title">{REQUESTS_HEADING}</h2>
        <ol className="req-path">
          {steps.map((s, i) => (
            <li key={s.title} className="req-step">
              <span className="np-step-num" aria-hidden="true">
                {i + 1}
              </span>
              <div className="req-text">
                <h3 className="np-h3">{s.title}</h3>
                {s.body.map((b) => (
                  <p key={b}>{b}</p>
                ))}
              </div>
              {s.draw}
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/** Band 10 (15.10): the ownership panel as its own band, a ledger. The fourth row under `LEADS_REACH_OWNER` and `TERMS_PAGE_APPROVED`. */
function WhatWeNeverOwn({ requestsRow, alt }: { requestsRow: boolean; alt: boolean }) {
  const rows: { label: string; text: string; icons: IconName[] }[] = [
    { label: "Site", text: PANEL_SITE_ROW, icons: ["site"] },
    { label: "Google profile", text: PANEL_PROFILE_ROW, icons: ["pin"] },
    ...(requestsRow ? [{ label: OWN_REQUESTS_ROW.label, text: OWN_REQUESTS_ROW.text, icons: ["form", "download"] as IconName[] }] : []),
  ];
  return (
    <section className={alt ? "np-section tone-alt" : "np-section"} id="own">
      <div className="np-container">
        <h2 className="np-h1 sec-title">{OWN_PANEL_TITLE}</h2>
        <dl className={`own-list own-list-${rows.length}`}>
          {rows.map((r) => (
            <div key={r.label} className="own-row">
              <dt>
                <Draw kind="own">
                  {r.icons.map((name) => (
                    <Icon key={name} name={name} />
                  ))}
                </Draw>
                {r.label}
              </dt>
              <dd>{r.text}</dd>
            </div>
          ))}
        </dl>
      </div>
    </section>
  );
}

/**
 * 14.10. The heading and 13.7's turns-away list. Rows 2, 4 and the note moved
 * to 14.4; row 3 is removed (it counted the design versions); row 1 stays
 * refused (INV-16).
 */
function CheckedBeforeYouSee() {
  return (
    <section className="np-section on-ink" id="checked">
      <div className="np-container">
        <h2 className="np-h1 sec-title">{CHECKED_HEADING}</h2>
        <div className="chk-away">
          <h3 className="np-h3">{TURNS_AWAY_HEADING}</h3>
          <ul>
            {TURNS_AWAY.map((line) => (
              <li key={line}>
                <Icon name="no" />
                <p>{line}</p>
              </li>
            ))}
          </ul>
          <p className="chk-close">{TURNS_AWAY_CLOSE}</p>
        </div>
      </div>
    </section>
  );
}

/** Band 12 (13.4, kept) with V6-L1 over it, and only over it. Two halves on a rule. */
function ListingAndSite({ profileChanges }: { profileChanges: boolean }) {
  return (
    <section className="np-section" id="listing">
      <div className="np-container">
        <div className="sec-head">
          <p className="np-eyebrow">{LISTING_EYEBROW}</p>
          <h2 className="np-h1 sec-title">{LISTING_HEADING}</h2>
        </div>
        <div className="ls-grid">
          <div className="ls-card">
            <Icon name="pin" />
            <h3 className="np-h3">{LISTING_PROFILE.label}</h3>
            <p>{FAQ_RANKINGS.first}</p>
            <p className="ls-strong">{listingProfileLine(profileChanges)}</p>
          </div>
          <div className="ls-card">
            <Icon name="site" />
            <h3 className="np-h3">{LISTING_SITE.label}</h3>
            <p className="ls-strong">{LISTING_SITE.build}</p>
          </div>
        </div>
      </div>
    </section>
  );
}

function AskAnyone() {
  const rows: { q: string; a: string }[] = [
    // "Only on a page that shows the price": this page renders the ladder.
    { q: ASK_PRICE.q, a: ASK_PRICE.a },
  ];
  return (
    <section className="np-section" id="ask-anyone">
      <div className="np-container">
        <h2 className="np-h1 sec-title">{ASK_HEADING}</h2>
        <ul className="ask-list">
          {rows.map((r) => (
            <li key={r.q} className="ask-item">
              <p className="ask-q">{r.q}</p>
              <p className="ask-a">{r.a}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/**
 * 12.9's note body: KK10-N1, then K3-N4's first sentence, imported and never
 * retyped (docs/03 kk10). K3-H2 as a statement was cut with K3-H2 (issue #26):
 * no visitor can see a site before paying today.
 */
export function founderNoteSentences(): string[] {
  return [FOUNDER_INTRO, firstSentence(WILL_NOT_AFTER_DOMAIN[0])];
}

/** 12.9, a quiet personal card: no photo, no icon, one paragraph and a signature. */
function FounderNote() {
  return (
    <section className="np-section tone-alt" id="about">
      <div className="np-container">
        <div className="about-card">
          <h2 className="about-title">{FOUNDER_HEADING}</h2>
          <p className="about-note">{founderNoteSentences().join(" ")}</p>
          <p className="about-sign">{FOUNDER_SIGNATURE}</p>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The hero art                                                                */
/* -------------------------------------------------------------------------- */

/**
 * One phone showing a generated page scrolled into its content, as a
 * wireframe in the product palette (docs/design/landing-system.md 3.8): a
 * header, a section heading bar, four service rows, a tinted panel with a
 * house drawn in CSS, and the call bar pinned at the thumb. It is the scrolled
 * state on purpose: docs/05 6.1 holds the bar off a phone's first screen, so a
 * first screen with the bar on it would show something our sites never do.
 * Behind it, the signal rings (3.7) spread from the call bar's dot. No
 * business name, no number, no word, no svg, no image file: empty elements
 * and CSS, and the whole thing is `aria-hidden`. It is not a product shot
 * (FX2), because it shows no site anyone could mistake for a real one, and it
 * reads no tenant theme.
 */
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <i className="hv-rings" />
      <div className="hv-phone">
        <div className="hv-screen">
          <div className="hv-head">
            <i className="hv-plate" />
            <i className="hv-name" />
            <i className="hv-menu" />
          </div>
          <div className="hv-sec">
            <i className="hv-h2" />
            <i className="hv-l" />
          </div>
          <div className="hv-rows">
            <div className="hv-row">
              <b />
              <i />
            </div>
            <div className="hv-row">
              <b />
              <i />
              <i />
            </div>
            <div className="hv-row">
              <b />
              <i />
            </div>
            <div className="hv-row">
              <b />
              <i />
              <i />
            </div>
          </div>
          <div className="hv-panel">
            <i className="hv-house" />
          </div>
          <div className="hv-call">
            <div className="hv-pill">
              <i className="hv-dot" />
              <i className="hv-bar" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Type and styles                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The landing page's one webfont: Archivo 800, vendored, served from
 * `/_fonts` (INV-30, no third-party load), read from the font manifest by
 * family and weight rather than through a tenant theme. Its metric-matched
 * local fallbacks are the measured Archivo metrics under this page's own
 * family names. Body copy stays on the system stack. Archivo sets three roles
 * only, display, title and figure (docs/design/landing-system.md 3.2).
 */
const DISPLAY_FILES = FONT_FILES.filter((f) => f.family === "Archivo" && f.weights.includes(800));
const DISPLAY_FACE = DISPLAY_FILES.find((f) => f.subset === "latin");
const FALLBACK_LOCAL_FACES = FALLBACK_METRICS["Archivo"]?.faces ?? [];
const fallbackName = (local: string): string => `landing fallback ${local}`;
const DISPLAY_STACK = ["Archivo", ...FALLBACK_LOCAL_FACES.map((f) => `"${fallbackName(f.local)}"`), "Arial", "sans-serif"].join(",");

export const LANDING_FONT_CSS = minifyCss(
  [
    ...DISPLAY_FILES.map(
      (f) =>
        `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url(${fontHref(f)}) format("woff2");unicode-range:${f.unicodeRange}}`,
    ),
    ...FALLBACK_LOCAL_FACES.map((f) => {
      const src = FALLBACK_LOCALS[f.local][f.weight === 400 ? "regular" : "bold"].map((n) => `local("${n}")`).join(",");
      return `@font-face{font-family:"${fallbackName(f.local)}";font-style:normal;font-weight:${f.weight};src:${src};size-adjust:${f.sizeAdjust}%;ascent-override:${f.ascentOverride}%;descent-override:${f.descentOverride}%;line-gap-override:${f.lineGapOverride}%}`;
    }),
  ].join("\n"),
);

/**
 * Layout only: every colour, size, radius and shadow is a token from
 * `./product-surface`. Band tones, top to bottom (15.2): surface hero, ink
 * strip, [alt samples], surface phone, alt who, surface how it works, alt
 * what you get, [surface requests], surface own (alt when requests render),
 * ink checked, surface listing, alt pricing, surface refusals, alt founder
 * note, surface questions to ask, alt questions, ink ask. No two neighbours
 * match in any branch, three ink bands. Two card-grid bands (who, what you
 * get); the sample row is a row, the listing a pair, the ladder its own
 * pattern.
 */
export const LANDING_CSS = minifyCss(`
.lp{--lp-font:${DISPLAY_STACK}}
.lp .np-section{padding:var(--np-band) 0}
.lp .tone-alt{background:var(--np-surface-alt)}

/* Archivo: display, title, figure. */
.lp .np-display,.lp .sec-title,.lp .stat-figure,.lp .np-step-num,.lp .chk-figure,#pricing .tier .price,.lp .ask .np-h1,.lp .interest-sent .np-h1{
  font-family:var(--lp-font);font-weight:800}
.lp .np-display{font-size:var(--np-display);line-height:1.02;letter-spacing:-.022em;word-spacing:.04em;text-wrap:balance}
.lp .sec-title,.lp .ask .np-h1,.lp .interest-sent .np-h1{margin:0 0 var(--np-head-gap);font-size:var(--np-title);line-height:1.08;
  letter-spacing:-.018em;word-spacing:.03em;text-wrap:balance;max-width:22ch}
/* One head pattern: title, then the lead under it, one left-aligned column. */
.sec-head{display:grid;gap:16px;max-width:760px;margin-bottom:var(--np-head-gap)}
.sec-head .sec-title{margin:0}
.sec-lead{max-width:46ch}

/* One icon language: a 24px stroke glyph on a 44px tile. */
.ico{flex:0 0 auto;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.tile,.get-ladder .ico,.ls-card .ico,.ls-note .ico,.will-not .ico,.chk-away li .ico{
  display:inline-grid;place-items:center;flex:0 0 auto;width:44px;height:44px;padding:10px;border-radius:var(--np-radius-m);
  background:var(--np-accent-tint);color:var(--np-accent)}
.tile .ico{width:24px;height:24px;padding:0;background:none}
.chk-away li .ico{background:var(--np-ink-tile);color:var(--np-inverse)}

/* Hero: words 7 of 12, the phone 5 of 12; with the FX2 shot, 6 and 6. */
.lp .hero{position:relative;overflow:hidden;padding:${fluid(32, 88)} 0 ${fluid(48, 96)}}
.hero-grid{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:48px 64px;align-items:center}
.hero-grid>*{min-width:0}
.hero-has-shot .hero-grid{grid-template-columns:minmax(0,6fr) minmax(0,6fr)}
.lp .hero-eyebrow{display:inline-flex;align-items:flex-start;gap:10px;margin-bottom:24px;padding:7px 14px 7px 10px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface);line-height:1.35;letter-spacing:.1em}
.hero-eyebrow::before{content:"";flex:0 0 auto;width:8px;height:8px;margin:3px 3px 0;border-radius:50%;background:var(--np-accent);
  box-shadow:0 0 0 3px var(--np-surface),0 0 0 4.5px var(--np-signal)}
.hero-grid h1{margin:0 0 24px}
.hero-sub{max-width:46ch;margin-bottom:32px}
.hero-ask{display:flex;align-items:center;gap:16px 24px;flex-wrap:wrap}
.lp .hero-cta{min-height:56px;padding:0 28px;font-size:17px}
.hero-cta::after{content:"";width:8px;height:8px;margin-left:2px;border-right:2px solid currentColor;border-top:2px solid currentColor;transform:rotate(45deg)}
.hero-samples{margin:20px 0 0;font-size:var(--np-body)}.hero-samples a{display:inline-flex;align-items:center;min-height:44px;font-weight:700;color:var(--np-accent)}
.hero-look{flex-basis:100%;margin:0;font-size:var(--np-small);line-height:1.45;color:var(--np-ink)}
.hero-price{margin:0;font-size:var(--np-small);line-height:1.45;color:var(--np-ink-muted)}
.hero-price-lead{display:block;font-size:var(--np-h3);font-weight:700;color:var(--np-ink);letter-spacing:-.005em}
.hero-disclosure{margin-top:24px;max-width:60ch}

/* The phone, sized from one width so the rings can find the call bar's dot. */
.hero-visual{position:relative;display:grid;place-items:center;min-width:0}
.hero-art{position:relative;--pw:${fluid(232, 292)};--call-y:calc(10px + (var(--pw) - 20px) * .11)}
.hero-art i,.hero-art b{display:block}
.hv-rings{position:absolute;left:50%;top:calc(100% - var(--call-y));width:1100px;height:1100px;transform:translate(-50%,-50%);pointer-events:none;
  background:repeating-radial-gradient(circle at center,transparent 0 62px,var(--np-signal) 62px 64px);
  -webkit-mask-image:radial-gradient(circle at center,#000 0 18%,transparent 52%);mask-image:radial-gradient(circle at center,#000 0 18%,transparent 52%)}
.hv-phone{position:relative;width:var(--pw);aspect-ratio:292/600;padding:10px;border-radius:44px;background:var(--np-ink);box-shadow:var(--np-shadow-lift)}
.hv-phone::before{content:"";position:absolute;z-index:2;top:20px;left:50%;width:28%;height:20px;transform:translateX(-50%);border-radius:var(--np-radius-pill);background:var(--np-ink)}
.hv-screen{height:100%;overflow:hidden;border-radius:34px;background:var(--np-surface);display:flex;flex-direction:column;container-type:inline-size}
.hv-head{flex:0 0 auto;display:flex;align-items:center;gap:3cqw;height:24cqw;padding:10cqw 7cqw 0;border-bottom:1px solid var(--np-line)}
.hv-plate{width:9cqw;height:9cqw;border-radius:2.4cqw;background:var(--np-ink)}
.hv-name{width:30cqw;height:3cqw;border-radius:2cqw;background:var(--np-line)}
.hv-menu{margin-left:auto;width:9cqw;height:7cqw;background:linear-gradient(var(--np-ink),var(--np-ink)) 0 0/100% 1.3cqw no-repeat,
  linear-gradient(var(--np-ink),var(--np-ink)) 0 50%/100% 1.3cqw no-repeat,linear-gradient(var(--np-ink),var(--np-ink)) 0 100%/100% 1.3cqw no-repeat}
.hv-sec{flex:0 0 auto;display:flex;flex-direction:column;gap:3cqw;padding:9cqw 7cqw 2cqw}
.hv-h2{width:62%;height:6cqw;border-radius:1.6cqw;background:var(--np-ink)}
.hv-l{width:84%;height:2.6cqw;border-radius:2cqw;background:var(--np-line)}
.hv-rows{flex:0 0 auto;display:grid;gap:4cqw;padding:5cqw 7cqw 7cqw}
.hv-row{display:flex;align-items:center;gap:4cqw}
.hv-row b{flex:0 0 auto;width:9cqw;height:9cqw;border-radius:2.4cqw;background:var(--np-accent-tint)}
.hv-row i{flex:1;height:2.6cqw;border-radius:2cqw;background:var(--np-line)}
.hv-row i+i{flex:.6}
.hv-panel{flex:0 0 auto;display:grid;place-items:center;margin:0 7cqw;aspect-ratio:16/10;border-radius:5cqw;background:var(--np-accent-tint)}
.hv-house{width:22cqw;height:20cqw;background:var(--np-accent);
  clip-path:polygon(50% 0,100% 46%,86% 46%,86% 100%,58% 100%,58% 66%,42% 66%,42% 100%,14% 100%,14% 46%,0 46%)}
.hv-call{margin-top:auto;flex:0 0 auto;display:grid;place-items:center;height:22cqw;background:var(--np-accent)}
.hv-pill{display:flex;align-items:center;gap:3cqw;height:12cqw;padding:0 7cqw 0 5cqw;border-radius:var(--np-radius-pill);background:var(--np-accent-ink)}
.hv-dot{width:3.4cqw;height:3.4cqw;border-radius:50%;background:var(--np-accent);box-shadow:0 0 0 1.2cqw var(--np-accent-ink),0 0 0 1.8cqw var(--np-signal)}
.hv-bar{width:22cqw;height:2.6cqw;border-radius:2cqw;background:var(--np-signal)}

/* Proof strip: the lead cell at figure size, three cells ruled beside it. */
.lp .strip{padding:var(--np-band-s) 0}
.stats{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:minmax(0,1.9fr) repeat(3,minmax(0,1fr));align-items:start}
.stats li{display:flex;flex-direction:column;gap:6px;padding:4px 28px;border-left:1px solid var(--np-ink-line)}
.stats .stat-lead{padding-left:0;border-left:0}
.lp .stat-figure{color:var(--np-surface);margin:0;font-size:var(--np-h2);line-height:1.12;letter-spacing:-.012em;text-wrap:balance}
.stats .stat-lead .stat-figure{font-size:var(--np-figure);letter-spacing:-.02em}
.stat-caption{color:var(--np-inverse)}
.stats-disclosure{margin-top:32px;padding-top:20px;border-top:1px solid var(--np-ink-line)}

/* What you get: cards, three to a row; five lay out three and two. */
.get-grid{list-style:none;margin:0;padding:0;display:grid;gap:var(--np-gap);grid-template-columns:repeat(6,minmax(0,1fr))}
.get-card{grid-column:span 2;display:flex;flex-direction:column;gap:12px;padding:24px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-l);box-shadow:var(--np-shadow-raise)}
.get-card:first-child:nth-last-child(4),.get-card:first-child:nth-last-child(4)~.get-card,
.get-card:first-child:nth-last-child(5)~.get-card:nth-child(n+4){grid-column:span 3}
.get-lead{margin:0;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.get-rest{margin:0;color:var(--np-ink-muted)}
.get-ladder{margin-top:var(--np-gap);display:flex;gap:16px;align-items:center;padding:20px 24px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-l)}
.get-ladder-ship{margin:0 0 4px;font-weight:700}

/* Listing and website: the one pair of cards, then the refusal on a rule. */
.ls-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:var(--np-gap)}
.ls-card{padding:28px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface)}
.ls-card .ico{margin-bottom:16px}
.ls-card .np-h3{margin:0 0 12px}
.ls-card p{margin:0 0 12px;color:var(--np-ink-muted)}
.ls-card p:last-child{margin-bottom:0}
.ls-card .ls-strong{color:var(--np-ink);font-weight:700}
.ls-note{display:flex;align-items:center;gap:16px;margin-top:24px;padding-top:24px;border-top:1px solid var(--np-line)}
.ls-note p{margin:0;font-weight:700}

/* How it works: four nodes on one drawn line, no cards. */
.how-steps{list-style:none;margin:0;padding:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:32px 24px}
.how-step{position:relative;display:flex;flex-direction:column;gap:12px}
.how-step:not(:last-child)::after{content:"";position:absolute;top:calc(var(--how-art) + 12px + 21px);left:56px;right:-12px;height:2px;border-radius:2px;background:var(--np-edge);opacity:.45}
.lp .how-step .np-step-num{width:44px;height:44px;margin-bottom:8px;border:2px solid var(--np-accent);background:var(--np-surface);
  color:var(--np-accent);font-size:18px;box-shadow:0 0 0 6px var(--np-surface)}
.how-step .np-h3{max-width:20ch}
.how-body{margin:0;color:var(--np-ink-muted);max-width:34ch;overflow-wrap:break-word}

.chk-proof{padding:28px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface-alt)}
.chk-rows{list-style:none;margin:0;padding:0}
.chk-row{display:grid;gap:8px;padding:20px 0;border-bottom:1px solid var(--np-line)}
.chk-row:first-child{padding-top:0}
.chk-figure{margin:0;font-size:var(--np-figure);line-height:1;letter-spacing:-.02em;color:var(--np-ink)}
.chk-caption{margin:0;color:var(--np-ink-muted)}
.chk-note{margin-top:16px;display:flex;flex-wrap:wrap;gap:4px 16px;font-size:var(--np-small);line-height:1.55;color:var(--np-ink-muted)}
.chk-note p{margin:0}
.chk-note time{color:var(--np-ink);font-weight:700}

/* 14.10, on ink: the heading, then what the check turns away as a raised panel. */
.lp #checked .sec-title{color:var(--np-surface)}
.chk-away{padding:28px;border-radius:var(--np-radius-l);background:var(--np-ink-raised);border:1px solid var(--np-ink-line)}
.chk-away .np-h3{margin:0 0 8px;color:var(--np-surface)}
.chk-away ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));column-gap:48px}
.chk-away li{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-bottom:1px solid var(--np-ink-line)}
.chk-away li p{margin:0;padding-top:10px;color:var(--np-surface)}
.chk-close{margin:16px 0 0;font-weight:700;color:var(--np-surface)}

/* Pricing, on the alternate surface so the cards are raised off it. The
   ladder is shared with /claim and /account; this is scoped to #pricing. */
#pricing .ladder-line{max-width:none;margin-bottom:var(--np-gap);padding:16px 20px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-m)}
#pricing .tier .price{font-size:var(--np-figure);line-height:1;letter-spacing:-.025em}
#pricing .sec-head{text-align:center;margin-left:auto;margin-right:auto}
#pricing .sec-lead{margin-left:auto;margin-right:auto}

/* 12.8, the refusals: a ruled list in two columns. */
.will-not{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 48px}
.will-not li{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--np-line)}
.will-not p{margin:0;padding-top:10px}

/* Questions to ask anyone: ruled pairs, no boxes. */
.ask-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 48px}
.ask-item{padding:24px 0;border-top:1px solid var(--np-line)}
.ask-q{margin:0 0 8px;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.ask-a{margin:0;color:var(--np-ink-muted)}

/* The founder note (12.9): a letter on the page, no box, no photo, no icon. */
.about-card{max-width:760px}
.about-title{margin:0 0 16px;font-size:var(--np-micro);font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.about-note{margin:0;font-size:var(--np-lead);line-height:1.65;color:var(--np-ink);max-width:56ch;text-wrap:pretty}
.about-sign{display:flex;align-items:center;gap:16px;margin:24px 0 0;font-size:var(--np-h3);font-weight:700}
.about-sign::before{content:"";flex:0 0 auto;width:32px;height:2px;border-radius:2px;background:var(--np-accent)}

/* Questions: a native accordion beside a sticky head. */
.faq-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,2fr);gap:24px 64px;align-items:start}
.faq{border-top:1px solid var(--np-line)}
.faq-grid .sec-title{position:sticky;top:104px}
.faq-item{border-bottom:1px solid var(--np-line)}
.faq-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:20px;padding:20px 4px;min-height:44px}
.faq-item summary::-webkit-details-marker{display:none}
.faq-item summary::after{content:"";flex:0 0 auto;width:32px;height:32px;border-radius:50%;border:1.5px solid var(--np-edge);
  background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat,
  linear-gradient(var(--np-accent),var(--np-accent)) center/2px 12px no-repeat}
.faq-item[open] summary::after{background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat;border-color:var(--np-accent)}
@media (forced-colors:active){
.faq-item summary::after{forced-color-adjust:none;border-color:CanvasText;background:linear-gradient(CanvasText,CanvasText) center/12px 2px no-repeat,linear-gradient(CanvasText,CanvasText) center/2px 12px no-repeat}
.faq-item[open] summary::after{border-color:CanvasText;background:linear-gradient(CanvasText,CanvasText) center/12px 2px no-repeat}
}
.faq-q{font-size:var(--np-h3);font-weight:700;line-height:1.3}
.faq-a{padding:0 52px 24px 4px;max-width:70ch;color:var(--np-ink-muted)}
.faq-a p{margin:0 0 12px}
.faq-a p:last-child{margin-bottom:0}
.qa-exit{padding-left:12px;border-left:2px solid var(--np-edge)}

/* The ask, on ink: the form on a raised panel, the signal rings behind it. */
.lp #get-started{position:relative;overflow:hidden}
.lp #get-started::before{content:"";position:absolute;right:0;bottom:0;width:1200px;height:1200px;transform:translate(50%,50%);pointer-events:none;
  background:repeating-radial-gradient(circle at center,transparent 0 62px,var(--np-ink-line) 62px 64px);
  -webkit-mask-image:radial-gradient(circle at center,#000 0 20%,transparent 50%);mask-image:radial-gradient(circle at center,#000 0 20%,transparent 50%)}
.ask-grid{position:relative;display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:40px 64px;align-items:center}
.lp .ask .np-h1,.lp .interest-sent .np-h1{margin:12px 0 16px;color:var(--np-surface)}
.ask .np-lead{max-width:40ch}
.interest-form{background:var(--np-ink-raised);border:1px solid var(--np-ink-line);border-radius:var(--np-radius-l);padding:28px}
.interest-form .np-btn{min-height:56px;font-size:17px}
.fine{margin-top:16px}
.np-section.on-ink .fine a{color:var(--np-surface);font-weight:700;text-decoration:underline}
.interest-sent{grid-column:1/-1;max-width:52ch}

/* FX2, under the gallery flip only: one sample, laptop and phone, the caption
   under them at body size, nothing over the caption or the laptop's bar (C1).
   No rings anywhere in this hero (MM1-F1). */
.shot{position:relative;margin:0;padding:0 ${fluid(56, 96)} ${fluid(40, 56)} 0}
.shot-laptop{position:relative;border-radius:var(--np-radius-m);overflow:hidden;background:var(--np-ink-raised);border:1px solid var(--np-ink-line);box-shadow:var(--np-shadow-lift)}
.shot-chrome{display:flex;align-items:center;gap:6px;height:36px;padding:0 12px}
.shot-chrome i{display:block;flex:0 0 auto;width:9px;height:9px;border-radius:50%;background:var(--np-ink-line)}
.shot-addr{flex:1;min-width:0;margin-left:6px;padding:4px 10px;border-radius:var(--np-radius-s);background:var(--np-ink);color:var(--np-inverse);
  font-size:var(--np-micro);font-weight:700;line-height:16px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.shot-laptop img{display:block;width:100%;height:auto;background:var(--np-ink)}
.shot-phone{position:absolute;right:0;bottom:0;width:${fluid(116, 168)};padding:6px;border-radius:${fluid(20, 28)};background:var(--np-ink);box-shadow:var(--np-shadow-lift)}
.shot-phone img{display:block;width:100%;height:auto;border-radius:${fluid(15, 22)};background:var(--np-surface)}
.shot-caption{margin-top:16px;max-width:calc(100% - ${fluid(72, 120)});font-size:var(--np-body);line-height:1.5;color:var(--np-ink-muted)}

/* Band 4, under the gallery flip only: a scroll-snap row, the next card always peeking. */
.smp-row{list-style:none;margin:0 calc(-1 * var(--np-gutter));padding:4px var(--np-gutter) 20px;display:grid;grid-auto-flow:column;
  grid-auto-columns:minmax(260px,calc((100% - 2 * var(--np-gap)) / 3.25));gap:var(--np-gap);overflow-x:auto;scroll-snap-type:x mandatory;
  scroll-padding-left:var(--np-gutter);overscroll-behavior-x:contain}
.smp-row>li{scroll-snap-align:start}
/* Issue #765: on a phone, one whole card and a 12px edge of the next. A card's words start 21px in, so none are cut. */
@media (max-width:599px){.smp-row{grid-auto-columns:calc(100% + var(--np-gutter) - var(--np-gap) - 12px)}}
/* Printed, a scroll row keeps only what fits the page width, so the third card was cut in half on Letter
   paper. On paper the cards wrap onto rows instead, each card kept whole on one page. */
@media print{
  .smp-row{grid-auto-flow:row;grid-auto-columns:auto;grid-template-columns:repeat(auto-fit,minmax(min(100%,200px),1fr));
    margin:0;padding:4px 0 0;overflow:visible}
  .smp-row>li{break-inside:avoid}
}
.smp-card{display:flex;flex-direction:column;gap:8px;height:100%;padding:12px 12px 20px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);
  background:var(--np-surface);box-shadow:var(--np-shadow-raise);text-decoration:none;color:var(--np-ink)}
.smp-thumb{display:block;margin-bottom:8px;border-radius:var(--np-radius-m);overflow:hidden;border:1px solid var(--np-ink-line);background:var(--np-ink-raised);padding-top:14px}
.smp-thumb img{display:block;width:100%;height:auto}
.smp-trade,.smp-name,.smp-label,.smp-go{padding:0 8px}
.smp-name{font-size:var(--np-h3);line-height:1.3;font-weight:700}
.smp-label{font-size:var(--np-small);line-height:1.5;color:var(--np-ink-muted)}
.smp-go{margin-top:auto;padding-top:8px;font-weight:700;color:var(--np-accent)}
.smp-card:hover .smp-go{text-decoration:underline}
.smp-photo-note{margin:0;max-width:60ch;font-size:15px;line-height:1.5;color:var(--np-ink)}
.smp-all{margin:16px 0 0}.smp-all a{font-weight:700;color:var(--np-accent)}

/* The drawings: one container, .lp-draw (mm1 question 3). Empty elements,
   CSS and the stroke glyphs only: no text, no image, no svg text. */
.lp-draw i,.lp-draw b,.lp-draw span{display:block}
.lp-draw .ico{display:block}
/* Windows high contrast: forced colours repaint every fill, and these
   drawings are mostly fills, so the phone and others went blank (#700). They
   hold no text, so they keep their own colours. The bare icon drawings (.tile,
   .d-own) have no backdrop of their own and stay with the system colours. */
@media (forced-colors:active){.lp-draw:not(.tile):not(.d-own){forced-color-adjust:none}}

/* Band 5: columns, each a drawing, a label, its rows; the figures beside them. */
.ph-cols{display:grid;gap:var(--np-head-gap) 48px;align-items:start}
.ph-cols-2{grid-template-columns:minmax(0,7fr) minmax(0,5fr)}
.ph-cols-3{grid-template-columns:repeat(3,minmax(0,1fr))}
.ph-col{display:grid;gap:12px;align-content:start}
.ph-label{margin-top:12px}
.ph-rows{list-style:none;margin:0;padding:0;border-top:1px solid var(--np-line)}
.ph-rows li{display:flex;gap:12px;align-items:flex-start;padding:14px 0;border-bottom:1px solid var(--np-line)}
.ph-rows li::before{content:"";flex:0 0 auto;width:8px;height:8px;margin-top:.62em;border-radius:50%;background:var(--np-accent)}
.ph-rows p{margin:0}
.d-phone,.d-form{display:grid;height:240px;border-radius:var(--np-radius-l);background:var(--np-surface-alt);overflow:hidden}
.d-phone{position:relative;padding:0}
.d-form{place-items:center;padding:24px}
/* Anchored to the stage's foot, so the call bar always shows and the top fades out. */
.dp-frame{position:absolute;left:50%;bottom:0;transform:translateX(-50%);width:min(calc(100% - 48px),260px);height:calc(100% - 24px);padding:8px 8px 0;border-radius:36px 36px 0 0;background:var(--np-ink);
  -webkit-mask-image:linear-gradient(transparent,#000 34%);mask-image:linear-gradient(transparent,#000 34%)}
.d-phone-full{height:452px}
.d-phone-full .dp-frame{-webkit-mask-image:none;mask-image:none}
.d-phone-full .dp-screen{justify-content:flex-start;padding-top:28px}
.lp .d-phone-full .dp-bar{margin-top:auto}
.dp-screen{height:100%;display:flex;flex-direction:column;justify-content:flex-end;gap:10px;border-radius:28px 28px 0 0;background:var(--np-surface);overflow:hidden}
.dp-screen>*{flex:0 0 auto;margin:0 16px}
.dp-h2{width:58%;height:12px;border-radius:4px;background:var(--np-ink)}
.dp-l{width:80%;height:6px;border-radius:3px;background:var(--np-line)}
.dp-rows{display:grid;gap:10px;padding:6px 0}
.dp-rows span{display:flex;align-items:center;gap:10px}
.dp-rows b{flex:0 0 auto;width:18px;height:18px;border-radius:5px;background:var(--np-accent-tint)}
.dp-rows i{flex:1;height:6px;border-radius:3px;background:var(--np-line)}
.dp-panel{height:52px;border-radius:12px;background:var(--np-accent-tint)}
.lp .dp-bar{display:flex;align-items:center;justify-content:center;gap:10px;height:56px;margin:4px 0 0;background:var(--np-accent)}
.dp-call{display:flex!important;align-items:center;gap:8px;height:32px;padding:0 16px 0 12px;border-radius:var(--np-radius-pill);background:var(--np-accent-ink);color:var(--np-accent)}
.dp-call i{width:52px;height:6px;border-radius:3px;background:var(--np-signal)}
.dp-text{display:grid!important;place-items:center;width:32px;height:32px;border-radius:50%;background:var(--np-accent-ink);color:var(--np-accent)}
.dp-call .ico,.dp-text .ico{width:16px;height:16px;stroke-width:2.2}
.df-card{width:min(100%,240px);display:grid;gap:10px;padding:18px;border-radius:var(--np-radius-m);background:var(--np-surface);border:1px solid var(--np-line);box-shadow:var(--np-shadow-raise)}
.df-card i{height:22px;border:1.5px solid var(--np-edge);border-radius:6px}
.df-card .df-tall{height:40px}
.df-card b{height:26px;margin-top:4px;border-radius:var(--np-radius-s);background:var(--np-accent)}

/* Band 6: three cards in one row, each closing on its must-have fragment, then the other-trades line. */
.who-grid{list-style:none;margin:0;padding:0;display:grid;gap:var(--np-gap);grid-template-columns:repeat(4,minmax(0,1fr))}
.who-card{display:flex;flex-direction:column;gap:12px;padding:24px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-l);box-shadow:var(--np-shadow-raise)}
.who-card .tile{margin-bottom:4px}
.who-kinds{margin:0;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.who-kinds a{color:var(--np-accent);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:3px;padding:10px 0}
.who-kinds:has(a){line-height:1.75}
.who-site{margin:0;color:var(--np-ink-muted)}
.who-any-kinds{margin:0;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.who-any-cta{margin:auto 0 0}
.who-card>.lp-draw:last-child{margin-top:auto;padding:14px;border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.d-week{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}
.d-week i,.d-week b{height:28px;border-radius:6px}
.d-week i{border:1.5px solid var(--np-edge)}
.d-week b{background:var(--np-accent)}
.d-prices{display:grid;gap:8px}
.d-prices span{display:flex;align-items:center;gap:12px}
.d-prices span i{flex:1;height:6px;border-radius:3px;background:var(--np-line)}
.d-prices span b{flex:0 0 auto;width:64px;height:14px;border:1.5px solid var(--np-edge);border-radius:4px}
.d-prices .d-lic{width:44%;height:12px;margin-top:4px;border:1.5px solid var(--np-accent);border-radius:4px}
.d-receipt{display:flex;gap:16px;align-items:stretch}
.dr-slip{flex:0 0 auto;width:76px;display:grid!important;gap:6px;padding:10px 8px;background:var(--np-surface);border:1.5px solid var(--np-edge);border-radius:4px}
.dr-slip i{height:5px;border-radius:3px;background:var(--np-line)}
.dr-slip b{justify-self:end;width:60%;height:8px;border-radius:3px;background:var(--np-ink)}
.dr-rows{flex:1;display:grid!important;gap:10px;align-content:center}
.dr-rows i{height:16px;border:1.5px solid var(--np-edge);border-radius:4px}
.d-hours{display:flex;gap:16px;align-items:center}
.dh-week{flex:1;display:grid!important;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.dh-week i{height:28px;border-radius:4px;background:var(--np-accent-tint);border:1px solid var(--np-line)}
.dh-tiles{flex:0 0 auto;display:grid!important;grid-template-columns:repeat(2,22px);gap:6px}
.dh-tiles b{height:22px;border-radius:5px;border:1.5px solid var(--np-edge)}
.d-people{display:flex;gap:16px;align-items:center}
.dpp-cards{flex:1;display:grid!important;gap:8px}
.dpp-cards>span{display:grid!important;grid-template-columns:22px minmax(0,1fr);grid-template-rows:8px 8px;column-gap:10px;row-gap:6px;align-items:center}
.dpp-cards b{grid-row:1/span 2;height:22px;border-radius:6px;border:1.5px solid var(--np-edge)}
.dpp-cards i{height:6px;border-radius:3px;background:var(--np-line)}
.dpp-cards i+i{width:60%}
.dpp-fees{flex:0 0 38%;display:grid!important;gap:8px}
.dpp-fees i{height:8px;border-bottom:1.5px solid var(--np-edge)}

/* Band 7: a drawing over each step at desktop, under its words when the line turns down the left. */
.how-steps{--how-art:88px}
.how-step .lp-draw{order:-1;height:var(--how-art);padding:12px;border-radius:var(--np-radius-m);background:var(--np-surface-alt);color:var(--np-accent)}
.ds-page,.ds-browser{height:100%;display:grid!important;gap:6px;align-content:start;padding:10px;background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ds-page b{width:55%;height:9px;border-radius:3px;background:var(--np-ink)}
.ds-page i,.ds-browser>i{height:5px;border-radius:3px;background:var(--np-line)}
.ds-page i:nth-child(3),.ds-browser>i:last-child{width:72%}
.ds-addr{display:flex!important;align-items:center;gap:6px;height:16px;padding:0 8px;margin-bottom:4px;border-radius:var(--np-radius-pill);background:var(--np-surface-alt)}
.ds-addr .ico{width:10px;height:10px;stroke-width:2.4}
.ds-addr i{flex:1;height:4px;border-radius:2px;background:var(--np-line)}
.d-s-check{display:grid;gap:8px;align-content:center}
.d-s-check span{display:flex;align-items:center;gap:10px}
.d-s-check b{flex:0 0 auto;width:14px;height:14px;border:1.5px solid var(--np-edge);border-radius:3px;background:var(--np-surface)}
.d-s-check i{flex:1;height:6px;border-radius:3px;background:var(--np-line)}
.d-s-pay{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.d-s-pay span{display:grid;align-content:space-between;padding:8px;background:var(--np-surface);border:1px solid var(--np-line);border-radius:6px}
.d-s-pay i{height:5px;border-radius:3px;background:var(--np-line)}
.d-s-pay b{height:10px;border-radius:3px;background:var(--np-accent)}
.d-s-glyph{display:grid;place-items:center}
.d-s-glyph .ico{width:34px;height:34px;stroke-width:1.5}

/* Band 8: a drawing per card, round the card's glyph. */
.d-card{display:flex;align-items:center;gap:14px;height:76px;padding:14px;margin-bottom:4px;border-radius:var(--np-radius-m);background:var(--np-surface-alt)}
.dc-art{position:relative;flex:1;display:grid!important;gap:7px}
.dc-art i{height:6px;border-radius:3px;background:var(--np-line)}
.dc-art i:first-child{width:60%;height:9px;background:var(--np-edge)}
.dc-art i:nth-child(2){width:88%}
.dc-art i:nth-child(3){width:72%}
.dc-tile{flex:0 0 auto;display:grid!important;place-items:center;width:44px;height:44px;border-radius:var(--np-radius-m);background:var(--np-accent-tint);color:var(--np-accent)}
.d-c-pages .dc-art{display:flex!important;gap:6px}
.d-c-pages .dc-art i{flex:1;width:auto;height:42px;border:1.5px solid var(--np-edge);border-radius:4px;background:var(--np-surface)}
.d-c-check .dc-art i{max-width:72%}
.d-c-check .dc-art::after{content:"";position:absolute;top:-6px;bottom:-6px;left:80%;width:2px;border-radius:1px;background:var(--np-accent)}
.d-c-lock .dc-art i:first-child{width:92%;height:18px;border:1.5px solid var(--np-edge);border-radius:var(--np-radius-pill);background:var(--np-surface)}
.d-c-camera .dc-art{grid-template-columns:repeat(3,minmax(0,1fr))}
.d-c-camera .dc-art i{width:auto;height:40px;border-radius:6px;background:var(--np-accent-tint);border:1px solid var(--np-line)}
.d-c-form .dc-art i{width:100%;height:12px;background:none;border:1.5px solid var(--np-edge)}

/* Band 9, under LEADS_REACH_OWNER only: the request path down one line, a tile per step. */
.req-grid{display:grid;grid-template-columns:minmax(0,4fr) minmax(0,8fr);gap:var(--np-head-gap) 64px;align-items:start}
.lp .req-grid .sec-title{position:sticky;top:104px;margin:0}
.req-path{list-style:none;margin:0;padding:0}
.req-step{position:relative;display:grid;grid-template-columns:44px minmax(0,1fr) 152px;column-gap:24px;padding-bottom:var(--np-head-gap)}
.req-step:last-child{padding-bottom:0}
.req-step:not(:last-child)::after{content:"";position:absolute;left:21px;top:52px;bottom:8px;width:2px;border-radius:2px;background:var(--np-edge);opacity:.45}
.lp .req-step .np-step-num{width:44px;height:44px;border:2px solid var(--np-accent);background:var(--np-surface);color:var(--np-accent);font-size:18px}
.req-text{display:grid;gap:8px;align-content:start;padding-top:9px}
.req-text p{margin:0;color:var(--np-ink-muted)}
.req-step .lp-draw{height:auto;aspect-ratio:4/3;display:grid;place-items:center;padding:12px;border-radius:var(--np-radius-m);background:var(--np-surface-alt);color:var(--np-accent)}
.req-step .df-card{box-shadow:none;padding:12px;gap:6px}
.req-step .df-card i{height:12px}.req-step .df-card .df-tall{height:18px}.req-step .df-card b{height:14px;margin-top:2px}
.d-r-glyph{display:flex!important;gap:14px;justify-content:center;align-items:center}
.d-r-glyph .ico{width:34px;height:34px;stroke-width:1.5}
.d-r-page{gap:10px;justify-items:center;align-content:center}
.d-r-page>i{width:76%;height:9px;border-radius:4px;background:var(--np-ink)}
.d-r-page>i+i{width:56%;background:var(--np-line)}
.dr-pill{display:grid!important;place-items:center;width:44px;height:24px;border-radius:var(--np-radius-pill);background:var(--np-accent);color:var(--np-accent-ink)}
.dr-pill .ico{width:14px;height:14px;stroke-width:2.2}
.req-step .d-r-list{gap:9px;align-content:center;justify-items:stretch;padding:14px 18px}
.d-r-list>i{height:6px;border-radius:3px;background:var(--np-line)}
.d-r-list .ico{justify-self:end;width:18px;height:18px}

/* Band 10: what we never own, a ruled ledger of three rows (four under its two flags). */
.own-list{margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 32px;border-top:1px solid var(--np-line)}
.own-list-4{grid-template-columns:repeat(4,minmax(0,1fr))}
.own-row{padding:24px 0 8px}
.own-row dt{display:flex;align-items:center;gap:16px;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.own-row dd{margin:12px 0 0;color:var(--np-ink-muted)}
.d-own{display:flex;align-items:center;justify-content:center;gap:2px;flex:0 0 auto;min-width:44px;height:44px;padding:0 10px;
  border-radius:var(--np-radius-m);background:var(--np-accent-tint);color:var(--np-accent)}

@media (max-width:1060px){
  .stats{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:28px}
  .stats .stat-lead{grid-column:1/-1;padding-bottom:24px;border-bottom:1px solid var(--np-ink-line)}
  .stats li:nth-child(2){padding-left:0;border-left:0}
}
/* Five nodes need about 1060px in a row; below that the line runs down the left. */
@media (max-width:1060px){
  .how-steps{grid-auto-flow:row;grid-template-columns:1fr;gap:0}
  .how-step{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:16px;row-gap:8px;padding-bottom:32px}
  .how-step:last-child{padding-bottom:0}
  .lp .how-step .np-step-num{grid-row:1/span 6;margin:0}
  .how-step>:not(.np-step-num){grid-column:2}
  .how-step .np-h3{padding-top:9px}
  .how-step:not(:last-child)::after{display:block;top:56px;bottom:12px;left:21px;right:auto;width:2px;height:auto}
}
@media (max-width:900px){
  .hero-grid{grid-template-columns:1fr;gap:32px}
  .faq-grid,.ask-grid{grid-template-columns:1fr}
  .faq-grid .sec-title{margin-bottom:4px;position:static}
  .will-not,.ask-list{grid-template-columns:1fr}
  .get-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .get-card,.get-card:first-child:nth-last-child(4),.get-card:first-child:nth-last-child(4)~.get-card,
  .get-card:first-child:nth-last-child(5)~.get-card:nth-child(n+4){grid-column:auto}
}
@media (max-width:760px){
  .ls-grid{grid-template-columns:1fr}
}
@media (max-width:640px){
  .hero-ask{flex-direction:column;align-items:stretch}
  .lp .hero-cta{width:100%}
  .hv-rings{width:760px;height:760px;background:repeating-radial-gradient(circle at center,transparent 0 46px,var(--np-signal) 46px 48px)}
  .stats{grid-template-columns:1fr;row-gap:0}
  .stats li,.stats li:nth-child(2){padding:16px 0;border-left:0;border-bottom:1px solid var(--np-ink-line)}
  .stats li:last-child{border-bottom:0;padding-bottom:0}
  .stats .stat-lead{padding-top:0}
  .get-grid{grid-template-columns:1fr;gap:12px}
  .get-ladder{align-items:flex-start;padding:20px}
  .ls-card{padding:20px}
  .chk-away ul{grid-template-columns:1fr}
  .chk-away{padding:20px}
  .interest-form{padding:20px}
  .faq-a{padding-right:4px}
  #pricing .tier{padding:24px 20px}
  #pricing .sec-head{text-align:left}
}

/* v6 at narrower widths. */
@media (max-width:1060px){
  .how-step .lp-draw{order:0;width:min(100%,220px);height:72px;margin-top:4px}
  .ph-cols-3{grid-template-columns:repeat(2,minmax(0,1fr))}
  .ph-cols-3 .chk-proof{grid-column:1/-1}
  .own-list-4{grid-template-columns:repeat(2,minmax(0,1fr))}
  .who-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
}
@media (max-width:900px){
  .ph-cols-2,.ph-cols-3{grid-template-columns:1fr}
  .who-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .who-card:last-child:nth-child(odd){grid-column:1/-1}
  .req-grid{grid-template-columns:1fr}
  .lp .req-grid .sec-title{position:static}
  .own-list,.own-list-4{grid-template-columns:1fr}
  .own-row{padding:20px 0;border-bottom:1px solid var(--np-line)}
  .hero-has-shot .hero-grid{grid-template-columns:1fr}
  .shot{max-width:640px}
}
@media (max-width:640px){
  .who-grid{grid-template-columns:1fr;gap:12px}
  .who-card{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:16px;row-gap:8px;padding:20px}
  .who-card .tile{margin:0}
  .who-kinds,.who-any-kinds{padding-top:9px}
  .who-site,.who-card>.lp-draw:last-child,.who-any-cta{grid-column:1/-1}
  .get-card{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:16px;row-gap:4px;padding:20px}
  .d-card{grid-row:1/span 2;align-self:start;height:auto;padding:0;margin:0;background:none}
  .d-card .dc-art{display:none!important}
  .get-lead,.get-rest{grid-column:2}
  .get-lead{padding-top:9px}
  .req-step{grid-template-columns:44px minmax(0,1fr)}
  .req-step .lp-draw{grid-column:2;margin-top:12px;max-width:168px;aspect-ratio:16/9}
  .d-phone,.d-form{height:208px}
  /* The full wireframe is the crop again on a phone: the call bar always shows. */
  .d-phone-full .dp-frame{-webkit-mask-image:linear-gradient(transparent,#000 34%);mask-image:linear-gradient(transparent,#000 34%)}
  .d-phone-full .dp-screen{justify-content:flex-end;padding-top:0}
  .lp .d-phone-full .dp-bar{margin-top:4px}
  .shot{display:grid;padding:0}
  .shot-laptop,.shot-phone{grid-area:1/1}
  .shot-chrome{height:30px;padding:0 8px}
  .shot-chrome i{display:none}
  /* #394: at 12px the address needs about 300px of text; a 320px phone gives the bar 242px,
     so it read "tessaloma-p". Below 640px it scales with the viewport, up to the same 12px. */
  .shot-addr{margin-left:0;padding:4px 8px;font-size:clamp(9px,calc(4vw - 3.5px),12px)}
  .shot-phone{position:relative;right:auto;bottom:auto;justify-self:end;align-self:end;width:92px;margin:0 -6px -10px 0;padding:4px;border-radius:16px}
  .shot-phone img{border-radius:12px}
  .shot-caption{grid-area:2/1;max-width:none;margin-top:24px}
}

/* Motion, transform only, never opacity (docs/05 5.2.6), and only for a
   reader who has not asked for less. The phone settles once on load; below
   the fold, cards rise on a scroll-driven timeline. The rings never move: a
   pulse would read as a ringing phone, which is an outcome. */
@media screen and (prefers-reduced-motion:no-preference){
  .hv-phone{animation:lp-settle .9s cubic-bezier(.2,.7,.2,1) .1s both}
  @supports (animation-timeline:view()){
    .get-card,.ls-card,#pricing .tier{animation:lp-rise linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
  }
}
@keyframes lp-settle{from{transform:translateY(22px)}to{transform:none}}
@keyframes lp-rise{from{transform:translateY(28px)}to{transform:none}}
`);
