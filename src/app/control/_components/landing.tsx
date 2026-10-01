import type { ReactNode } from "react";
import { preload } from "react-dom";
import { fontHref } from "@/lib/design/fonts/faces";
import { FALLBACK_LOCALS, FALLBACK_METRICS } from "@/lib/design/fonts/fallback";
import { FONT_FILES } from "@/lib/design/fonts/manifest";
import { iconSvg, packIcon } from "@/lib/design/icons";
import { fluid } from "@/lib/design/tokens";
import type { PackId } from "@/lib/industry/packs";
import { tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, DOMAIN_IF_WE_REGISTER, EXPORT_PROFILE, OFFER_EXPORT_SITE } from "@/lib/render/html";
import { FOUNDATION_PHOTO_SENTENCE, LADDER_LINE } from "@/app/_lib/billing/copy";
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
  FORM_BUTTON,
  FORM_FINE_PRINT,
  FORM_HEADING,
  FORM_SENT_HEADING,
  GET_CHECKED,
  GET_HOSTING,
  GET_PAGES,
  GET_PHONE_EVERY_PAGE,
  GET_PHONE_IF_ANY,
  GET_PHOTO_LINK,
  GET_WEBSITE,
  HERO_BUTTON,
  HERO_EYEBROW,
  HERO_HEADLINE,
  HERO_SUBHEAD,
  heroPriceLine,
  INTEREST_AFTER_SUBMIT,
  INTEREST_BEFORE_SUBMIT,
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
  ASK_DOMAIN,
  ASK_HEADING,
  ASK_NOTICE,
  ASK_PRICE,
  ASK_WRITING,
  CHECKED_HEADING,
  CHECKED_NOTE,
  CHECKED_OFFHOST,
  GET_CHECKED_HOME,
  LISTING_HEADING,
  LISTING_PROFILE,
  LISTING_SITE,
  TURNS_AWAY,
  TURNS_AWAY_CLOSE,
  TURNS_AWAY_HEADING,
  WHO_HEADING,
  WHO_LEAD_V5,
  WHO_ROWS,
  FAQ_CALLS_COUNT,
  GET_QUOTE_FORM,
  HERO_HEADLINE_LEADS,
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
  asStatement,
  FOUNDER_HEADING,
  FOUNDER_INTRO,
  FOUNDER_SIGNATURE,
} from "./landing-copy";
import { LANDING_PROOF_RUN, offHostRow, proofDateLabel, speedFigure, speedRow } from "./landing-proof";
import { liveCheckoutWouldOpen, photoLinkShips, type LandingState } from "./landing-conditions";
import { TierLadder } from "./tier-ladder";
import { minifyCss, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

/**
 * The control host's landing page, v2 (docs/copy-funnel-spec.md section 12),
 * built only from the lines pinned in docs/03 "Ruling 2026-09-29 (sprint
 * kk3)" plus the constants and by-reference lines that ruling names. Every
 * word comes from `./landing-copy` or an approved constant; this file adds
 * none. A pure view of `LandingState`, so `../page.test.ts` renders every
 * coupling branch.
 *
 * Out on purpose, never a placeholder: the sample row and the hero product
 * shot (FX2, `SAMPLES_GALLERY_APPROVED` false), step 4 "You fix what's wrong"
 * (Brendan's email and his correction commitment), FAQ 7 (cancel timing), the
 * tier extras (12.7.1), and the form's "Questions?" line (12.11: its words
 * are not yet quoted as approved, so it has no constant to render even when
 * `CONTACT_INBOX_LIVE` turns on).
 *
 * Server Component, no client JavaScript: the questions are native
 * `<details>`, and every button is a fragment link or a form post.
 */
export function Landing({ state }: { state: LandingState }) {
  // The display face is the largest text on the first screen, so it is the
  // one file worth a preload (the same rule fonts/faces.ts fontPreload keeps
  // for a tenant page). React hoists this into <head>.
  if (DISPLAY_FACE) preload(fontHref(DISPLAY_FACE), { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  const foundation = tierById("foundation");
  const photo = photoLinkShips(state.gate);
  const pay = liveCheckoutWouldOpen(state.gate, state.stripeCheckoutBuilt) ? STEP_PAY_LIVE : STEP_PAY_TEST;
  const [priceLead, priceRest] = splitFirst(heroPriceLine(foundation.priceUsd));

  // 14.7: the phone line moved to 14.4 and is not printed twice; V5-D1 only where requests reach the owner.
  const deliverables: { icon: IconName; text: string }[] = [
    { icon: "site", text: GET_WEBSITE },
    ...(state.pageSetConfirmed ? [{ icon: "pages" as const, text: GET_PAGES }] : []),
    // K3-D4 while every page is checked; growth's home-page line, true today, in its place until then (kk4).
    { icon: "check" as const, text: state.qaEveryPageConfirmed ? GET_CHECKED : GET_CHECKED_HOME },
    { icon: "lock", text: GET_HOSTING },
    ...(photo ? [{ icon: "camera" as const, text: GET_PHOTO_LINK }] : []),
    ...(state.leadsReachOwner ? [{ icon: "mail" as const, text: GET_QUOTE_FORM }] : []),
  ];

  // 14.6: step 3 while the confirm step gates checkout; the last step becomes V5-W5's under LEADS_REACH_OWNER.
  // V5-W6 is refused, and STEP_AFTER.stays leaves only with the domain-flow commit, which LEADS_REACH_OWNER needs.
  const lastStep = state.leadsReachOwner
    ? {
        title: STEP_LIVE_TITLE,
        body: [
          REQUESTS_TO_EMAIL,
          ...(state.leadCountLive ? [REQUESTS_WEEKLY, REQUESTS_NOT_CALLS] : []),
          ...(photo ? [FOUNDATION_PHOTO_SENTENCE] : []),
          STEP_AFTER.cancel,
        ],
      }
    : { title: STEP_AFTER.title, body: [STEP_AFTER.stays, ...(photo ? [FOUNDATION_PHOTO_SENTENCE] : []), STEP_AFTER.cancel] };
  const steps: { title: string; body: string[] }[] = [
    { title: STEP_BUILD.title, body: [STEP_BUILD.body] },
    { title: STEP_LOOK.title, body: [STEP_LOOK.body] },
    ...(state.factConfirmStep ? [{ title: STEP_CHECK.title, body: [STEP_CHECK.before, STEP_CHECK.wrong, STEP_CHECK_HELD] }] : []),
    { title: pay.title, body: [pay.body] },
    lastStep,
  ];

  // V5-N1 only under LEAD_CAPTURE_LIVE, which needs ADR-0028 LF7's fence and its proof.
  const willNot = [
    ...WILL_NOT_BEFORE_DOMAIN,
    DOMAIN_IF_WE_REGISTER,
    ...WILL_NOT_AFTER_DOMAIN,
    ...(state.leadCaptureLive ? [WILL_NOT_SELL_REQUESTS] : []),
  ];

  const questions: { q: string; a: ReactNode }[] = [
    { q: FAQ_GOOGLE.q, a: <p>{`${FAQ_GOOGLE.a} ${firstSentence(DISCLOSURE_GBP)}`}</p> },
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
          <p className="qa-exit">{EXPORT_PROFILE}</p>
          <p className="qa-exit">{OFFER_EXPORT_SITE}</p>
        </>
      ),
    },
    {
      q: FAQ_RANKINGS.q,
      a: (
        <>
          <p>{FAQ_RANKINGS.first}</p>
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
      <SiteHeader />

      <main className="lp">
        {/* 12.3 hero: result first, the price beside the button. No product
            shot until FX2 (a servable, labeled sample): the art beside the
            words is a text-free phone wireframe in the product palette, no
            business, no number, no words, hidden from assistive tech, with
            the signal rings centred on its call bar
            (docs/design/landing-system.md 3.7 and 3.8). The ownership panel (12.1) is the ledger
            under the hero, so it never covers the call bar. */}
        <section className="np-section hero">
          <div className="np-container hero-grid">
            <div className="hero-words">
              <p className="np-eyebrow hero-eyebrow">{HERO_EYEBROW}</p>
              <h1 className="np-display">{state.leadsReachOwner ? HERO_HEADLINE_LEADS : HERO_HEADLINE}</h1>
              <p className="np-lead hero-sub">{HERO_SUBHEAD}</p>
              <div className="hero-ask">
                <a className="np-btn np-btn-primary hero-cta" href="#get-started">
                  {HERO_BUTTON}
                </a>
                <p className="hero-price">
                  <span className="hero-price-lead">{priceLead}</span> <span>{priceRest}</span>
                </p>
              </div>
              <p className="np-disclosure hero-disclosure">{DISCLOSURE_GBP}</p>
            </div>
            <div className="hero-visual">
              <HeroArt />
            </div>
          </div>
          <div className="np-container">
            <aside className="own-card" aria-label={OWN_PANEL_TITLE}>
              <p className="own-title">{OWN_PANEL_TITLE}</p>
              <dl className="own-list">
                <div className="own-row">
                  <dt>
                    <Icon name="globe" />
                    Domain
                  </dt>
                  <dd>{DOMAIN_IF_WE_REGISTER}</dd>
                </div>
                <div className="own-row">
                  <dt>
                    <Icon name="site" />
                    Site
                  </dt>
                  <dd>{PANEL_SITE_ROW}</dd>
                </div>
                <div className="own-row">
                  <dt>
                    <Icon name="pin" />
                    Google profile
                  </dt>
                  <dd>{PANEL_PROFILE_ROW}</dd>
                </div>
              </dl>
            </aside>
          </div>
        </section>

        {/* 8.3 proof strip, as shipped (12.1). */}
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
                <p className="np-h2 stat-figure">{STRIP_CELLS.cancel.figure}</p>
                <p className="np-small stat-caption">{STRIP_CELLS.cancel.caption}</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">${foundation.priceUsd}/mo</p>
                <p className="np-small stat-caption">{STRIP_CELLS.priceCaption}</p>
              </li>
            </ul>
            <p className="np-disclosure stats-disclosure">{DISCLOSURE_GBP}</p>
          </div>
        </section>

        {/* 14.4, in the slot the template band used to take (14.1 place 4). */}
        <OnAPhone state={state} />

        {/* 14.6: 8.5 steps 1 and 2, V5-W1 to W4 under the confirm step, the pay
            step by the live gate, then after you pay. */}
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
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* 12.5. The ladder lines render here and again above the cards, on
            purpose (approved). */}
        <section className="np-section" id="what-you-get">
          <div className="np-container">
            <h2 className="np-h1 sec-title">{WHAT_YOU_GET_HEADING}</h2>
            <ul className="get-grid">
              {deliverables.map((d) => {
                const [lead, rest] = splitFirst(d.text);
                return (
                  <li key={d.text} className="get-card">
                    <Icon name={d.icon} />
                    <p className="get-lead">{lead}</p>
                    {rest ? <p className="get-rest">{rest}</p> : null}
                  </li>
                );
              })}
            </ul>
            <div className="get-ladder">
              <Icon name="link" />
              <div>
                <p className="get-ladder-ship">{LADDER_LINE.ship}</p>
                <p className="np-small">{LADDER_LINE.coming}</p>
              </div>
            </div>
          </div>
        </section>

        {/* 14.8, after what you get (14.1 place 8). */}
        <WhoWeBuildFor />

        {/* 13.4, kept (14.9). */}
        <ListingAndSite />

        {/* 14.10: the heading and the turns-away list; its rows moved to 14.4. */}
        <CheckedBeforeYouSee />

        {/* 12.7: the one line above the ladder, then the ladder as approved. */}
        <section className="np-section" id="pricing">
          <div className="np-container">
            <div className="sec-head">
              <h2 className="np-h1 sec-title">Pricing</h2>
              <p className="np-lead sec-lead">{PRICING_LINE}</p>
            </div>
            <TierLadder anchorTo="#get-started" gate={state.gate} />
          </div>
        </section>

        {/* 12.8 */}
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

        {/* 13.6, after the refusals and never beside the ladder or the cards
            (8.4): the refusals band sits between them. */}
        <AskAnyone />

        {/* 12.9, version A, at 12.1's place 8: after the refusals (and 13.6,
            which 13.1 hangs off them), before the questions. */}
        <FounderNote />

        {/* 12.10, as an accordion with no script. */}
        <section className="np-section" id="questions">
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

        {/* 12.11 version T. `/api/interest` redirects to `/?sent=1#get-started`. */}
        <section className="np-section on-ink" id="get-started">
          <div className="np-container ask-grid">
            {state.sent ? <InterestSent /> : <InterestForm privacyLink={state.privacyPage} />}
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

function InterestForm({ privacyLink }: { privacyLink: boolean }) {
  return (
    <>
      <div className="ask">
        <p className="np-eyebrow">Get started</p>
        <h2 className="np-h1">{FORM_HEADING}</h2>
        <p className="np-lead">{INTEREST_BEFORE_SUBMIT}</p>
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
        <button type="submit" className="np-btn np-btn-on-ink np-btn-block">
          {FORM_BUTTON}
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

/** `?sent=1`: K3-F4 over the office's after-submit line. The "Questions?" line waits on Brendan's address. */
function InterestSent() {
  return (
    <div className="interest-sent" role="status">
      <p className="np-eyebrow">Sent</p>
      <h2 className="np-h1">{FORM_SENT_HEADING}</h2>
      <p className="np-lead">{INTEREST_AFTER_SUBMIT}</p>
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

type IconName = "site" | "pages" | "phone" | "check" | "lock" | "camera" | "globe" | "pin" | "link" | "no" | "follow" | "text" | "form" | "mail" | "count";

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
  // A bar at the foot of a screen, with the page moving over it.
  follow: (
    <>
      <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
      <path d="M9 7.5h6M9 10.5h6M6 16.5h12" />
    </>
  ),
  text: <path d="M4.5 5.5h15a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H10l-4.5 3.5v-3.5h-1a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z" />,
  form: (
    <>
      <rect x="4" y="3.5" width="16" height="17" rx="2" />
      <path d="M8 8h8M8 12h8M8 16h4" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5.5" width="18" height="13" rx="2" />
      <path d="M3.5 7l8.5 6 8.5-6" />
    </>
  ),
  count: <path d="M5 19.5V13M10 19.5V8.5M15 19.5V11M20 19.5V5M3.5 19.5h18" />,
};


/* -------------------------------------------------------------------------- */
/* Section 13                                                                  */
/* -------------------------------------------------------------------------- */

/** 13.2's rows in order, the pack each names. Its icon is the pack's own mark from the trade icon set. */
const WHO_PACKS: readonly PackId[] = ["trades_emergency", "trades_replacement", "auto_marine", "showroom_retail", "professional_b2b"];

function PackIcon({ pack }: { pack: PackId }) {
  // The same inline SVG a tenant site draws: aria-hidden, focusable false, no text.
  return <span className="tile" dangerouslySetInnerHTML={{ __html: iconSvg(packIcon(pack)) }} />;
}

function WhoWeBuildFor() {
  return (
    <section className="np-section" id="who-we-build-for">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{WHO_HEADING}</h2>
          <p className="np-lead sec-lead">{WHO_LEAD_V5}</p>
        </div>
        <ul className="who-grid">
          {WHO_ROWS.map((row, i) => (
            <li key={row.kinds} className="who-card">
              <PackIcon pack={WHO_PACKS[i] as PackId} />
              <p className="who-kinds">{row.kinds}</p>
              <p className="who-site">{row.site}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ListingAndSite() {
  return (
    <section className="np-section" id="listing">
      <div className="np-container">
        <h2 className="np-h1 sec-title">{LISTING_HEADING}</h2>
        <div className="ls-grid">
          <div className="ls-card">
            <Icon name="pin" />
            <h3 className="np-h3">{LISTING_PROFILE.label}</h3>
            <p>{firstSentence(DISCLOSURE_GBP)}</p>
            <p>{FAQ_RANKINGS.first}</p>
            <p className="ls-strong">{LISTING_PROFILE.noWork}</p>
          </div>
          <div className="ls-card">
            <Icon name="site" />
            <h3 className="np-h3">{LISTING_SITE.label}</h3>
            <p className="ls-strong">{LISTING_SITE.build}</p>
            <p>{`${FAQ_RANKINGS.before} ${RANKINGS_NOTHING_MOVES}`}</p>
          </div>
        </div>
        <div className="ls-note">
          <Icon name="no" />
          <p>{WILL_NOT_BEFORE_DOMAIN[0]}</p>
        </div>
      </div>
    </section>
  );
}

/**
 * 14.4, what your site does on a customer's phone. Rows 1 to 3 now; rows 4 to
 * 6 are the measured rows that left 13.5, printed only from
 * `LANDING_PROOF_RUN` exactly as before (C1, C2, KK8-R1) with V5-P5's caption
 * and no per-design list; rows 7 to 9 only under `LEADS_REACH_OWNER` (and
 * `LEAD_COUNT_LIVE` for 9). The DOM keeps 14.4's order; the grid puts the
 * measured rows beside the others.
 */
function OnAPhone({ state }: { state: LandingState }) {
  const speed = speedRow();
  const offHost = offHostRow();
  const now: { icon: IconName; text: string }[] = [
    { icon: "phone", text: state.phoneEveryPageConfirmed ? GET_PHONE_EVERY_PAGE : GET_PHONE_IF_ANY },
    { icon: "follow", text: state.phoneEveryPageConfirmed ? PHONE_CALL_FOLLOWS : PHONE_CALL_FOLLOWS_IF_ANY },
    { icon: "text", text: PHONE_TEXT },
  ];
  const requests: { icon: IconName; text: string }[] = state.leadsReachOwner
    ? [
        { icon: "form", text: PHONE_QUOTE_FORM },
        { icon: "mail", text: REQUESTS_TO_EMAIL },
        ...(state.leadCountLive ? [{ icon: "count" as const, text: `${REQUESTS_WEEKLY} ${REQUESTS_NOT_CALLS}` }] : []),
      ]
    : [];
  const rowList = (rows: { icon: IconName; text: string }[], cls: string) => (
    <ul className={cls}>
      {rows.map((r) => (
        <li key={r.text}>
          <Icon name={r.icon} />
          <p>{r.text}</p>
        </li>
      ))}
    </ul>
  );
  return (
    <section className="np-section" id="on-a-phone">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{PHONE_HEADING}</h2>
          <p className="np-lead sec-lead">{PHONE_LEAD}</p>
        </div>
        <div className="ph-grid">
          {rowList(now, "ph-list")}
          {speed || offHost ? (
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
          {requests.length > 0 ? rowList(requests, "ph-list ph-later") : null}
        </div>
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

function AskAnyone() {
  const rows: { q: string; a: string }[] = [
    { q: ASK_DOMAIN, a: DOMAIN_IF_WE_REGISTER },
    { q: ASK_NOTICE, a: FAQ_CANCEL.a },
    { q: ASK_WRITING, a: OFFER_EXPORT_SITE },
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
 * 12.9's note body, in version A's order: KK10-N1, K3-H2 as a statement,
 * K3-N4's first sentence, `OFFER_EXPORT_SITE`. The last three are imported
 * and derived, never retyped (docs/03 kk10).
 */
export function founderNoteSentences(): string[] {
  return [
    FOUNDER_INTRO,
    asStatement(HERO_HEADLINE),
    firstSentence(WILL_NOT_AFTER_DOMAIN[0]),
    OFFER_EXPORT_SITE,
  ];
}

/** 12.9, a quiet personal card: no photo, no icon, one paragraph and a signature. */
function FounderNote() {
  return (
    <section className="np-section" id="about">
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
 * `./product-surface`. Band tones, top to bottom: surface hero, ink strip,
 * surface who, alt what you get, surface listing, alt how it works, ink
 * checked, alt pricing, surface refusals, alt questions to ask, surface
 * founder note, alt questions, ink ask. No two neighbours match, three ink
 * bands. Two card-grid bands (what you get, listing); the pricing ladder is
 * its own pattern.
 */
export const LANDING_CSS = minifyCss(`
.lp{--lp-font:${DISPLAY_STACK}}
.lp .np-section{padding:var(--np-band) 0}
.lp section[id]{scroll-margin-top:80px}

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
.tile,.get-card .ico,.get-ladder .ico,.ls-card .ico,.ls-note .ico,.own-row .ico,.will-not .ico,.chk-away li .ico{
  display:inline-grid;place-items:center;flex:0 0 auto;width:44px;height:44px;padding:10px;border-radius:var(--np-radius-m);
  background:var(--np-accent-tint);color:var(--np-accent)}
.tile .ico{width:24px;height:24px;padding:0;background:none}
.chk-away li .ico{background:var(--np-ink-tile);color:var(--np-inverse)}

/* Hero: words 7 of 12, the phone 5 of 12, the ownership ledger under both. */
.lp .hero{position:relative;overflow:hidden;padding:${fluid(32, 88)} 0 ${fluid(48, 96)}}
.hero-grid{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:48px 64px;align-items:center}
.lp .hero-eyebrow{display:inline-flex;align-items:flex-start;gap:10px;margin-bottom:24px;padding:7px 14px 7px 10px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface);line-height:1.35;letter-spacing:.1em}
.hero-eyebrow::before{content:"";flex:0 0 auto;width:8px;height:8px;margin:3px 3px 0;border-radius:50%;background:var(--np-accent);
  box-shadow:0 0 0 3px var(--np-surface),0 0 0 4.5px var(--np-signal)}
.hero-grid h1{margin:0 0 24px}
.hero-sub{max-width:46ch;margin-bottom:32px}
.hero-ask{display:flex;align-items:center;gap:16px 24px;flex-wrap:wrap}
.lp .hero-cta{min-height:56px;padding:0 28px;font-size:17px}
.hero-cta::after{content:"";width:8px;height:8px;margin-left:2px;border-right:2px solid currentColor;border-top:2px solid currentColor;transform:rotate(45deg)}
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

/* The ownership panel (12.1) as a ledger under the hero: three rows, ruled. */
.own-card{position:relative;z-index:1;margin-top:${fluid(40, 64)};padding:24px 28px 8px;background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l)}
.own-title{margin:0;font-size:var(--np-micro);font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.own-list{margin:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 32px}
/* A dl group may hold only dt and dd, so the icon sits inside the dt and
   hangs in the row's left padding. */
.own-row{position:relative;padding:16px 0 16px 60px}
.own-row .ico{position:absolute;left:0;top:16px}
.own-row dt{font-size:var(--np-body);font-weight:700;padding-top:2px}
.own-row dd{margin:2px 0 0;font-size:var(--np-small);line-height:1.5;color:var(--np-ink-muted)}

/* Proof strip: the lead cell at figure size, three cells ruled beside it. */
.lp .strip{padding:var(--np-band-s) 0}
.stats{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:minmax(0,1.9fr) repeat(3,minmax(0,1fr));align-items:start}
.stats li{display:flex;flex-direction:column;gap:6px;padding:4px 28px;border-left:1px solid var(--np-ink-line)}
.stats .stat-lead{padding-left:0;border-left:0}
.lp .stat-figure{color:var(--np-surface);margin:0;font-size:var(--np-h2);line-height:1.12;letter-spacing:-.012em;text-wrap:balance}
.stats .stat-lead .stat-figure{font-size:var(--np-figure);letter-spacing:-.02em}
.stat-caption{color:var(--np-inverse)}
.stats-disclosure{margin-top:32px;padding-top:20px;border-top:1px solid var(--np-ink-line)}

/* Who we build for: a ledger, five ruled rows, not five narrow cards. */
.who-grid{list-style:none;margin:0;padding:0;border-top:1px solid var(--np-line)}
.who-card{display:grid;grid-template-columns:44px minmax(0,4fr) minmax(0,7fr);column-gap:24px;align-items:start;padding:20px 0;border-bottom:1px solid var(--np-line)}
.who-kinds{margin:0;padding-top:9px;font-size:var(--np-h3);line-height:1.3;font-weight:700}
.who-site{margin:0;padding-top:9px;max-width:60ch;color:var(--np-ink-muted)}

/* What you get: cards, three to a row; five lay out three and two. */
.get-grid{list-style:none;margin:0;padding:0;display:grid;gap:var(--np-gap);grid-template-columns:repeat(6,minmax(0,1fr))}
.get-card{grid-column:span 2;display:flex;flex-direction:column;gap:12px;padding:24px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-l);box-shadow:var(--np-shadow-raise)}
.get-card:first-child:nth-last-child(4),.get-card:first-child:nth-last-child(4)~.get-card,
.get-card:first-child:nth-last-child(5)~.get-card:nth-child(n+4){grid-column:span 3}
.get-card .ico{margin-bottom:4px}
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
.lp #how-it-works,.lp #who-we-build-for{background:var(--np-surface-alt)}
.how-steps{list-style:none;margin:0;padding:0;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);gap:32px 24px}
.how-step{position:relative;display:flex;flex-direction:column;gap:12px}
.how-step:not(:last-child)::after{content:"";position:absolute;top:21px;left:56px;right:-12px;height:2px;border-radius:2px;background:var(--np-edge);opacity:.45}
.lp .how-step .np-step-num{width:44px;height:44px;margin-bottom:8px;border:2px solid var(--np-accent);background:var(--np-surface);
  color:var(--np-accent);font-size:18px;box-shadow:0 0 0 6px var(--np-surface-alt)}
.how-step .np-h3{max-width:20ch}
.how-body{margin:0;color:var(--np-ink-muted);max-width:34ch}

/* 14.4, on a phone: the rows ruled on the left, the measured rows in a
   panel beside them; rows 7 to 9 under the first list when they render. */
.ph-grid{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);grid-template-areas:"now proof" "later proof";gap:0 64px;align-items:start}
.ph-list{grid-area:now;list-style:none;margin:0;padding:0;border-top:1px solid var(--np-line)}
.ph-later{grid-area:later;border-top:0}
.ph-list li{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-bottom:1px solid var(--np-line)}
.ph-list .ico{display:inline-grid;place-items:center;width:44px;height:44px;padding:10px;border-radius:var(--np-radius-m);background:var(--np-accent-tint);color:var(--np-accent)}
.ph-list p{margin:0;padding-top:9px}
.chk-proof{grid-area:proof;padding:28px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface-alt)}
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
.lp #pricing{background:var(--np-surface-alt)}
#pricing .ladder-line{max-width:none;margin-bottom:var(--np-gap);padding:16px 20px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-m)}
#pricing .tiers{gap:var(--np-gap)}
#pricing .tier{padding:28px 24px;border:1px solid var(--np-line);border-radius:var(--np-radius-l);background:var(--np-surface);box-shadow:var(--np-shadow-raise)}
#pricing .tier .np-h3{font-size:var(--np-micro);font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
#pricing .tier .price{font-size:var(--np-figure);line-height:1;letter-spacing:-.025em;padding:6px 0 20px;border-bottom:1px solid var(--np-line)}
#pricing .tier .terms{padding-top:8px}
#pricing .footer{margin-top:24px}

/* 12.8, the refusals: a ruled list in two columns. */
.will-not{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 48px}
.will-not li{display:flex;gap:16px;align-items:flex-start;padding:16px 0;border-top:1px solid var(--np-line)}
.will-not p{margin:0;padding-top:10px}

/* Questions to ask anyone: ruled pairs, no boxes. */
.lp #ask-anyone{background:var(--np-surface-alt)}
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
.lp #questions{background:var(--np-surface-alt)}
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

@media (max-width:1060px){
  .stats{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:28px}
  .stats .stat-lead{grid-column:1/-1;padding-bottom:24px;border-bottom:1px solid var(--np-ink-line)}
  .stats li:nth-child(2){padding-left:0;border-left:0}
  .ph-grid{grid-template-columns:1fr;grid-template-areas:"now" "proof" "later";row-gap:24px}
  .ph-later{border-top:1px solid var(--np-line)}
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
  .own-list{grid-template-columns:1fr}
  .own-row{border-bottom:1px solid var(--np-line)}
  .own-row:last-child{border-bottom:0}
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
  .own-card{padding:20px 20px 4px}
  .stats{grid-template-columns:1fr;row-gap:0}
  .stats li,.stats li:nth-child(2){padding:16px 0;border-left:0;border-bottom:1px solid var(--np-ink-line)}
  .stats li:last-child{border-bottom:0;padding-bottom:0}
  .stats .stat-lead{padding-top:0}
  .who-card{grid-template-columns:44px minmax(0,1fr);column-gap:16px;padding:16px 0}
  .who-site{grid-column:2;padding-top:4px}
  .get-grid{grid-template-columns:1fr;gap:12px}
  .get-card{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:16px;row-gap:4px;padding:20px}
  .get-card .ico{grid-row:1/span 2;margin:0}
  .get-lead,.get-rest{grid-column:2}
  .get-lead{padding-top:9px}
  .get-ladder{align-items:flex-start;padding:20px}
  .ls-card{padding:20px}
  .chk-away ul{grid-template-columns:1fr}
  .chk-away{padding:20px}
  .interest-form{padding:20px}
  .faq-a{padding-right:4px}
  #pricing .tier{padding:24px 20px}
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
