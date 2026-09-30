import type { ReactNode } from "react";
import { preload } from "react-dom";
import { fallbackFaceCss, fontHref, primaryFace, themeFontFiles } from "@/lib/design/fonts/faces";
import type { FontFile } from "@/lib/design/fonts/types";
import type { Theme } from "@/lib/design/themes";
import { THEME_IDS, THEMES, type ThemeId } from "@/lib/design/themes";
import { fluid } from "@/lib/design/tokens";
import { MOTIFS, everyPresentation, optionsFor } from "@/lib/design/variation";
import { checkPresentation } from "@/lib/design/contrast";
import { iconSvg, packIcon } from "@/lib/design/icons";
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
  CHECKED_CONTRAST,
  CHECKED_HEADING,
  CHECKED_NOTE,
  CHECKED_OFFHOST,
  CHECKED_SPEED,
  DESIGN_CAPTIONS,
  DESIGNS_HEADING,
  designsLead,
  GET_CHECKED_HOME,
  HARBOR_CAPTION_NO_OFFICES,
  LISTING_HEADING,
  LISTING_PROFILE,
  LISTING_SITE,
  TURNS_AWAY,
  TURNS_AWAY_CLOSE,
  TURNS_AWAY_HEADING,
  WHO_HEADING,
  WHO_LEAD,
  WHO_ROWS,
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

  const deliverables: { icon: IconName; text: string }[] = [
    { icon: "site", text: GET_WEBSITE },
    ...(state.pageSetConfirmed ? [{ icon: "pages" as const, text: GET_PAGES }] : []),
    { icon: "phone", text: state.phoneEveryPageConfirmed ? GET_PHONE_EVERY_PAGE : GET_PHONE_IF_ANY },
    // K3-D4 while every page is checked; growth's home-page line, true today, in its place until then (kk4).
    { icon: "check" as const, text: state.qaEveryPageConfirmed ? GET_CHECKED : GET_CHECKED_HOME },
    { icon: "lock", text: GET_HOSTING },
    ...(photo ? [{ icon: "camera" as const, text: GET_PHOTO_LINK }] : []),
  ];

  const steps: { title: string; body: string[] }[] = [
    { title: STEP_BUILD.title, body: [STEP_BUILD.body] },
    { title: STEP_LOOK.title, body: [STEP_LOOK.body] },
    { title: pay.title, body: [pay.body] },
    {
      title: STEP_AFTER.title,
      body: [STEP_AFTER.stays, ...(photo ? [FOUNDATION_PHOTO_SENTENCE] : []), STEP_AFTER.cancel],
    },
  ];

  const willNot = [...WILL_NOT_BEFORE_DOMAIN, DOMAIN_IF_WE_REGISTER, ...WILL_NOT_AFTER_DOMAIN];

  const questions: { q: string; a: ReactNode }[] = [
    { q: FAQ_GOOGLE.q, a: <p>{`${FAQ_GOOGLE.a} ${firstSentence(DISCLOSURE_GBP)}`}</p> },
    { q: FAQ_CALLS.q, a: <p>{FAQ_CALLS.a}</p> },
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
    { q: FAQ_TIME.q, a: <p>{state.inbox ? FAQ_TIME.withAddress : FAQ_TIME.withoutAddress}</p> },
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
            words is a text-free wireframe in the foundry palette, no business,
            no number, no words, hidden from assistive tech. The ownership
            panel sits over its corner (12.1, as shipped). */}
        <section className="np-section hero">
          <div className="np-container hero-grid">
            <div className="hero-words">
              <p className="np-eyebrow hero-eyebrow">{HERO_EYEBROW}</p>
              <h1 className="np-display">{HERO_HEADLINE}</h1>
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

        {/* 13.2, after the strip (spec 13.1). */}
        <WhoWeBuildFor />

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

        {/* 13.4, after what you get. */}
        <ListingAndSite />

        {/* 13.3: the five themes, drawn from their own tokens, with the
            pinned heading, lead and captions (docs/05 section 10.2). */}
        <ThemeShowcase />

        {/* 12.6: 8.5 steps 1 and 2 until version L, the pay step by the live
            gate, then after you pay. */}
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

        {/* 13.5 with 13.7 merged in, after how it works. */}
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
        <section className="np-section on-ink" id="will-not">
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

type IconName = "site" | "pages" | "phone" | "check" | "lock" | "camera" | "globe" | "pin" | "link" | "no";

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
};


/* -------------------------------------------------------------------------- */
/* Section 13                                                                  */
/* -------------------------------------------------------------------------- */

/** 13.2's rows in order, the pack each names. Its icon is the pack's own mark from the trade icon set. */
const WHO_PACKS: readonly PackId[] = ["trades_emergency", "trades_replacement", "auto_marine", "showroom_retail", "professional_b2b"];
/** Whether 13.2 carries the bookkeeping row, which Harbor's caption and 13.5 row 5 couple to. */
const BOOKKEEPING_LISTED = WHO_PACKS.includes("professional_b2b");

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
          <p className="np-lead sec-lead">{WHO_LEAD}</p>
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
 * 13.5. Row 2 and row 4 print only from `LANDING_PROOF_RUN` (C1, C2); row 3
 * is computed here from every presentation the design system can render.
 * Row 1 is refused (INV-16); row 5 is off while the bookkeeping row ships.
 */
const PRESENTATIONS = everyPresentation();
const AA_PASSING = PRESENTATIONS.filter((p) => checkPresentation(p).length === 0).length;
/** "135 of 135", or null the day one fails: the row never prints a partial count. */
export const CONTRAST_FIGURE = AA_PASSING === PRESENTATIONS.length ? `${AA_PASSING} of ${PRESENTATIONS.length}` : null;

function CheckedBeforeYouSee() {
  const speed = speedRow();
  const offHost = offHostRow();
  const measured = speed !== null || offHost;
  return (
    <section className="np-section on-ink" id="checked">
      <div className="np-container chk-grid">
        <div className="chk-main">
          <h2 className="np-h1 sec-title">{CHECKED_HEADING}</h2>
          <ul className="chk-rows">
            {speed ? (
              <li className="chk-row">
                <p className="chk-figure">{speedFigure(speed)}</p>
                <p className="chk-caption">{CHECKED_SPEED}</p>
                <ul className="chk-designs">
                  {speed.map((r) => (
                    <li key={r.theme}>
                      <span className="chk-design">{THEMES[r.theme].label}</span> <span className="chk-score">{String(r.median)}</span>
                    </li>
                  ))}
                </ul>
              </li>
            ) : null}
            {CONTRAST_FIGURE ? (
              <li className="chk-row">
                <p className="chk-figure">{CONTRAST_FIGURE}</p>
                <p className="chk-caption">{CHECKED_CONTRAST}</p>
              </li>
            ) : null}
            {offHost ? (
              <li className="chk-row">
                <p className="chk-figure">0</p>
                <p className="chk-caption">{CHECKED_OFFHOST}</p>
              </li>
            ) : null}
          </ul>
          {measured && LANDING_PROOF_RUN ? (
            <div className="chk-note">
              <p>{CHECKED_NOTE}</p>
              <p>
                <time dateTime={LANDING_PROOF_RUN.date}>{proofDateLabel(LANDING_PROOF_RUN.date)}</time>
              </p>
            </div>
          ) : null}
        </div>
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
 * A laptop and a phone showing a generated site as a wireframe, in the foundry
 * palette read from `THEMES`. Bars for headings, blocks for buttons, the
 * theme's dot-grid panel and lift shadow, the call bar a phone page carries.
 * No business name, no number, no word, no image file: it is empty elements
 * and CSS, and the whole thing is `aria-hidden`. It is not a product shot
 * (FX2), because it shows no site anyone could mistake for a real one.
 */
function HeroArt() {
  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hv-laptop">
        <div className="hv-lid">
          <div className="hv-screen">
            <SiteWire />
          </div>
        </div>
        <div className="hv-base" />
      </div>
      <div className="hv-phone">
        <div className="hv-screen">
          <SiteWire phone />
        </div>
      </div>
    </div>
  );
}

function SiteWire({ phone = false }: { phone?: boolean }) {
  return (
    <div className={phone ? "wf wf-phone" : "wf"}>
      <div className="wf-head">
        <i className="wf-plate" />
        <i className="wf-nav" />
        <i className="wf-nav" />
        <i className="wf-nav" />
        <i className="wf-call" />
      </div>
      <i className="wf-edge" />
      <div className="wf-hero">
        <div className="wf-copy">
          <i className="wf-h" />
          <i className="wf-h" />
          <i className="wf-h" />
          <i className="wf-l" />
          <i className="wf-l" />
          <div className="wf-btns">
            <i className="wf-btn" />
            <i className="wf-btn wf-ghost" />
          </div>
        </div>
        <div className="wf-panel">
          <i className="wf-mark" />
        </div>
      </div>
      <div className="wf-cards">
        <i className="wf-card" />
        <i className="wf-card" />
        <i className="wf-card" />
      </div>
      {phone ? <i className="wf-callbar" /> : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The theme showcase                                                          */
/* -------------------------------------------------------------------------- */

const SHOWCASE: readonly ThemeId[] = ["ironwood", "heritage", "harbor", "dispatch", "foundry"];
const SWATCHES = ["ink", "accent", "surface-alt", "line"] as const;

/**
 * The five themes as they are: each card is painted from the theme's own
 * tokens (palette, heading face and weight, radius, the default motif's edge
 * and texture) and composed the way that theme composes a first screen:
 * ironwood's hazard bracket and numbered list, heritage's crest header and
 * inverted hero, harbor's split with a ruled sheet, dispatch's rail and
 * framed notice, foundry's glow and lifted panel. The only words are the five
 * names, which are labels. The "Aa" specimen is generated content on an
 * `aria-hidden` element, drawn in the theme's own display face.
 */
/** ADR-0010's versions per design, counted from the option sets. Null if the designs ever differ. */
export function versionsPerDesign(): number | null {
  const counts = THEME_IDS.map((id) => optionsFor("accent", id).length * optionsFor("motif", id).length * optionsFor("rhythm", id).length);
  return counts.every((n) => n === counts[0]) ? (counts[0] as number) : null;
}

function ThemeShowcase() {
  const versions = versionsPerDesign();
  return (
    <section className="np-section showcase" id="designs">
      <div className="np-container">
        <div className="sec-head">
          <h2 className="np-h1 sec-title">{DESIGNS_HEADING}</h2>
          {versions !== null ? <p className="np-lead sec-lead">{designsLead(versions)}</p> : null}
        </div>
        <ul className="th-row">
          {SHOWCASE.map((id) => (
            <li key={id} className={`th-card th-${id}`}>
              <div className="th-screen" aria-hidden="true">
                <div className="th-head">
                  <i className="th-brand" />
                  <i className="th-nav" />
                  <i className="th-nav" />
                  <i className="th-nav" />
                </div>
                <i className="th-edge" />
                <div className="th-hero">
                  <div className="th-copy">
                    <span className="th-aa" />
                    <i className="th-l" />
                    <i className="th-l" />
                    <i className="th-btn" />
                  </div>
                  <i className="th-panel" />
                </div>
                <div className="th-list">
                  <i />
                  <i />
                  <i />
                </div>
              </div>
              <div className="th-meta">
                <p className="th-name">{THEMES[id].label}</p>
                <span className="th-swatches" aria-hidden="true">
                  {SWATCHES.map((k) => (
                    <i key={k} className={`sw sw-${k}`} />
                  ))}
                </span>
              </div>
              <p className="th-caption">{designCaption(id)}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

/** 13.3's caption. Harbor names offices only while 13.2 lists bookkeeping (the ruling's coupling). */
function designCaption(id: ThemeId): string {
  return id === "harbor" && !BOOKKEEPING_LISTED ? HARBOR_CAPTION_NO_OFFICES : DESIGN_CAPTIONS[id];
}

/** Each showcase card's custom properties, read from the theme and its default motif, never retyped. */
function showcaseVars(id: ThemeId): string {
  const t = THEMES[id];
  const c = t.color;
  const motif = MOTIFS[id].options.find((o) => o.id === MOTIFS[id].defaultId) ?? MOTIFS[id].options[0]!;
  return `.th-${id}{--surface:${c.surface};--surface-alt:${c.surfaceAlt};--ink:${c.ink};--ink-muted:${c.inkMuted};--accent:${c.accent};--accent-ink:${c.accentInk};--line:${c.line};--edge:${motif.edge};--texture:${motif.texture};--texture-size:${motif.textureSize};--edge-h:${Math.max(3, Math.round(motif.edgeHeight * 0.7))}px;--th-font:${t.font.heading};--th-weight:${t.font.headingWeight};--th-radius:${Math.min(t.shape.radius, 8)}px;--th-border:${t.shape.borderWidth}px}`;
}

/* -------------------------------------------------------------------------- */
/* Type and styles                                                             */
/* -------------------------------------------------------------------------- */

/**
 * The landing page's display face: Archivo 800, the vendored ironwood file,
 * served from `/_fonts` (INV-30, no third-party load) with ironwood's
 * metric-matched local fallbacks, so the swap moves almost nothing. Body copy
 * stays on the system stack: one webfont family for the words, the way a
 * tenant theme carries one. The four other faces are declared for the "Aa"
 * specimens only; the showcase band is `content-visibility:auto`, so a
 * browser does not ask for them until the band is near the screen.
 */
const DISPLAY = THEMES.ironwood;
const DISPLAY_FACE = primaryFace(DISPLAY);
export const LANDING_FONT_CSS = minifyCss(
  [
    faceRules(DISPLAY, { latinOnly: false }),
    fallbackFaceCss(DISPLAY),
    ...SHOWCASE.filter((id) => THEMES[id].font.webfont?.family !== DISPLAY.font.webfont?.family).map((id) =>
      faceRules(THEMES[id], { latinOnly: true }),
    ),
  ].join("\n"),
);

/**
 * The `@font-face` rules for the one weight a theme sets its headings in, in
 * the format `fontFaceCss` writes, from the same vendored manifest. A specimen
 * draws two latin letters, so it declares the latin file only.
 */
function faceRules(t: Theme, { latinOnly }: { latinOnly: boolean }): string {
  return themeFontFiles(t)
    .filter((f: FontFile) => f.weights.includes(t.font.headingWeight) && (!latinOnly || f.subset === "latin"))
    .map(
      (f) =>
        `@font-face{font-family:"${f.family}";font-style:${f.style};font-weight:${f.weight};font-display:swap;src:url(${fontHref(f)}) format("woff2");unicode-range:${f.unicodeRange}}`,
    )
    .join("\n");
}

const F = THEMES.foundry.color;

export const LANDING_CSS = minifyCss(`
.lp{--lp-font:${DISPLAY.font.heading};--lp-display:${fluid(40, 62)};--lp-title:${fluid(30, 48)};
  --lp-band:${fluid(64, 112)};--lp-card:0 1px 2px rgba(18,32,25,.05),0 18px 36px -26px rgba(18,32,25,.32);
  --lp-tint:rgba(18,104,76,.09)}
.np-header-row,.np-footer-row{max-width:1200px;padding-left:24px;padding-right:24px}
.lp .np-container{max-width:1200px;padding:0 24px}
.lp .np-section{padding:var(--lp-band) 0}
.lp section[id]{scroll-margin-top:72px}

/* Type: one display family, set heavy and tight. */
.lp .np-display,.lp .sec-title,.lp .stat-figure,.lp .np-step-num,#pricing .tier .price{font-family:var(--lp-font);font-weight:800}
.lp .np-display{font-size:var(--lp-display);line-height:1.03;letter-spacing:-.022em;word-spacing:.04em}
.lp .sec-title{margin:0 0 clamp(28px,20px + 2vw,48px);font-size:var(--lp-title);line-height:1.08;letter-spacing:-.018em;
  word-spacing:.03em;text-wrap:balance;max-width:22ch}
.sec-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:20px 64px;align-items:end;
  margin-bottom:clamp(28px,20px + 2vw,48px)}
.sec-head .sec-title{margin:0}
.sec-lead{max-width:48ch}

/* One icon language: a 24px stroke glyph on a tinted tile, everywhere. */
.ico{flex:0 0 auto;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.75;
  stroke-linecap:round;stroke-linejoin:round}

/* Hero. */
.lp .hero{position:relative;overflow:hidden;padding:${fluid(36, 88)} 0 ${fluid(56, 112)};
  background:radial-gradient(900px 560px at 92% 8%,rgba(18,104,76,.13),transparent 62%),
  radial-gradient(640px 420px at -4% 96%,rgba(18,104,76,.07),transparent 60%),var(--np-surface)}
.hero::before{content:"";position:absolute;inset:0;pointer-events:none;
  background-image:linear-gradient(rgba(18,32,25,.05) 1px,transparent 1px),linear-gradient(90deg,rgba(18,32,25,.05) 1px,transparent 1px);
  background-size:44px 44px;
  -webkit-mask-image:radial-gradient(ellipse 70% 80% at 78% 30%,#000 10%,transparent 70%);
  mask-image:radial-gradient(ellipse 70% 80% at 78% 30%,#000 10%,transparent 70%)}
.hero .np-container{position:relative}
.hero-grid{display:grid;grid-template-columns:minmax(0,1.08fr) minmax(0,.92fr);gap:48px 56px;align-items:center}
.hero-eyebrow{display:inline-flex;align-items:center;gap:10px;margin-bottom:22px;padding:7px 14px 7px 10px;
  border:1px solid var(--np-line);border-radius:999px;background:var(--np-surface);line-height:1.35}
.hero-eyebrow::before{content:"";flex:0 0 auto;width:8px;height:8px;border-radius:50%;background:var(--np-accent);
  box-shadow:0 0 0 4px rgba(18,104,76,.14)}
.hero-grid h1{margin:0 0 22px;text-wrap:balance}
.hero-sub{max-width:44ch;margin-bottom:32px;font-size:${fluid(17, 20)};color:var(--np-ink-muted)}
.hero-ask{display:flex;align-items:center;gap:16px 24px;flex-wrap:wrap}
.hero-cta{min-width:210px;min-height:58px;padding:0 30px;font-size:17px;border-radius:12px;
  box-shadow:0 1px 0 rgba(255,255,255,.18) inset,0 14px 28px -14px rgba(18,104,76,.8)}
.hero-cta::after{content:"";width:8px;height:8px;margin-left:4px;border-right:2px solid currentColor;border-top:2px solid currentColor;
  transform:rotate(45deg)}
.hero-price{margin:0;font-size:15px;line-height:1.45;color:var(--np-ink-muted);max-width:30ch;padding-left:20px;
  border-left:2px solid var(--np-line)}
.hero-price-lead{display:block;font-size:19px;font-weight:800;color:var(--np-ink);letter-spacing:-.01em}
.hero-disclosure{margin-top:22px;max-width:58ch}

/* The art: container units, so the wireframe scales with its frame. */
.hero-visual{position:relative;min-width:0}
.hero-art{position:relative;aspect-ratio:560/420;
  --f-surface:${F.surface};--f-alt:${F.surfaceAlt};--f-ink:${F.ink};--f-muted:${F.inkMuted};--f-accent:${F.accent};--f-line:${F.line}}
.hero-art::before{content:"";position:absolute;left:12%;right:4%;top:6%;bottom:2%;border-radius:50%;
  background:radial-gradient(closest-side,rgba(18,104,76,.22),transparent);filter:blur(8px)}
.hero-art i{display:block}
.hv-laptop{position:absolute;left:0;top:0;width:90%}
.hv-lid{position:relative;background:var(--np-ink);border-radius:18px 18px 6px 6px;padding:3.2% 3.2% 3.6%;
  box-shadow:0 0 0 1px rgba(255,255,255,.06) inset,0 44px 70px -40px rgba(18,32,25,.6),0 16px 30px -22px rgba(18,32,25,.45)}
.hv-lid::before{content:"";position:absolute;top:1.3%;left:50%;width:5px;height:5px;margin-left:-2.5px;border-radius:50%;background:#2E3B34}
.hv-screen{position:relative;overflow:hidden;background:var(--f-surface);container-type:inline-size}
.hv-laptop .hv-screen{aspect-ratio:16/10;border-radius:5px}
.hv-base{position:relative;height:0;padding-bottom:3.4%;margin:0 -7%;border-radius:0 0 14px 14px;
  background:linear-gradient(180deg,#DCE2D8,#AEB8B0);box-shadow:0 18px 30px -18px rgba(18,32,25,.5)}
.hv-base::before{content:"";position:absolute;left:42%;right:42%;top:0;height:40%;border-radius:0 0 8px 8px;background:#BFC8C0}
.hv-phone{position:absolute;right:0;bottom:0;width:27%;padding:2.2%;border-radius:clamp(18px,4cqw,30px);background:var(--np-ink);
  box-shadow:0 0 0 1px rgba(255,255,255,.07) inset,0 40px 60px -30px rgba(18,32,25,.65),0 12px 24px -16px rgba(18,32,25,.5)}
.hv-phone .hv-screen{aspect-ratio:9/19;border-radius:14px}
.hv-phone::before{content:"";position:absolute;z-index:2;top:3.2%;left:50%;width:30%;height:2.4%;transform:translateX(-50%);
  border-radius:99px;background:var(--np-ink)}

/* The wireframe, foundry's first screen: plate header, glow, split hero,
   dot-grid panel on a lift shadow, a row of cards. */
.wf{position:absolute;inset:0;display:flex;flex-direction:column}
.wf-head{flex:0 0 auto;height:7cqw;display:flex;align-items:center;gap:2.6cqw;padding:0 4.5cqw;border-bottom:1px solid var(--f-line)}
.wf-plate{width:3.8cqw;height:3.8cqw;border-radius:1cqw;background:var(--f-accent)}
.wf-nav{width:6.5cqw;height:1.1cqw;border-radius:1cqw;background:color-mix(in srgb,var(--f-ink) 22%,var(--f-surface))}
.wf-nav:nth-child(2){margin-left:auto}
.wf-call{width:11cqw;height:3.6cqw;border-radius:99px;background:var(--f-accent)}
.wf-edge{flex:0 0 auto;height:.8cqw;background:linear-gradient(90deg,var(--f-accent),color-mix(in srgb,var(--f-accent) 52%,var(--f-surface)))}
.wf-hero{flex:0 0 auto;display:grid;grid-template-columns:1.08fr .92fr;gap:4.5cqw;align-items:center;padding:5.2cqw 4.5cqw 4.4cqw;
  background:radial-gradient(125% 92% at 6% -22%,color-mix(in srgb,var(--f-accent) 11%,var(--f-surface)) 0%,var(--f-surface) 64%)}
.wf-copy{display:flex;flex-direction:column;gap:1.5cqw}
.wf-h{height:3.3cqw;border-radius:.7cqw;background:var(--f-ink);transform-origin:left center}
.wf-h:nth-child(1){width:94%}.wf-h:nth-child(2){width:80%}.wf-h:nth-child(3){width:52%}
.wf-l{height:1.2cqw;border-radius:1cqw;background:color-mix(in srgb,var(--f-muted) 42%,var(--f-surface))}
.wf-l:nth-child(4){width:92%;margin-top:1.4cqw}.wf-l:nth-child(5){width:70%}
.wf-btns{display:flex;gap:1.6cqw;margin-top:2cqw}
.wf-btn{width:15cqw;height:4.6cqw;border-radius:1.2cqw;background:var(--f-accent);box-shadow:0 1.2cqw 2.4cqw -1.4cqw var(--f-accent)}
.wf-ghost{width:12cqw;background:transparent;box-shadow:inset 0 0 0 .28cqw color-mix(in srgb,var(--f-ink) 22%,var(--f-surface))}
.wf-panel{position:relative;aspect-ratio:1/0.86;border-radius:2.4cqw;background-color:var(--f-alt);
  background-image:radial-gradient(color-mix(in srgb,var(--f-ink) 24%,transparent) 1px,transparent 1px);background-size:2.3cqw 2.3cqw;
  box-shadow:0 1px 2px rgba(16,24,20,.06),0 3cqw 6cqw -3cqw rgba(16,24,20,.28)}
.wf-mark{position:absolute;left:50%;top:50%;width:10cqw;height:10cqw;margin:-5cqw 0 0 -5cqw;border-radius:50%;
  background:var(--f-surface);box-shadow:0 0 0 1.6cqw color-mix(in srgb,var(--f-accent) 14%,transparent)}
.wf-mark::after{content:"";position:absolute;inset:30%;border-radius:.8cqw;background:var(--f-accent)}
.wf-cards{flex:0 0 auto;display:grid;grid-template-columns:repeat(3,1fr);gap:2.6cqw;padding:0 4.5cqw}
.wf-card{position:relative;height:13cqw;border:1px solid var(--f-line);border-radius:1.8cqw;background:var(--f-surface);
  box-shadow:0 1.4cqw 2.8cqw -2cqw rgba(16,24,20,.3)}
.wf-card::before{content:"";position:absolute;left:2.2cqw;top:2.2cqw;width:4cqw;height:4cqw;border-radius:1cqw;
  background:color-mix(in srgb,var(--f-accent) 16%,var(--f-surface))}
.wf-card::after{content:"";position:absolute;left:2.2cqw;right:2.2cqw;top:8cqw;height:1.1cqw;border-radius:1cqw;
  background:color-mix(in srgb,var(--f-muted) 40%,var(--f-surface));box-shadow:0 2.2cqw 0 -.1cqw color-mix(in srgb,var(--f-muted) 26%,var(--f-surface))}
/* The same site at phone width: stacked, a menu in place of the nav, and the call bar. */
.wf-phone .wf-head{height:17cqw;padding:0 7cqw}
.wf-phone .wf-plate{width:8cqw;height:8cqw;border-radius:2.2cqw}
.wf-phone .wf-nav{display:none}
.wf-phone .wf-call{margin-left:auto;width:10cqw;height:8cqw;border-radius:2cqw;background:transparent;
  background-image:linear-gradient(var(--f-ink),var(--f-ink)),linear-gradient(var(--f-ink),var(--f-ink)),linear-gradient(var(--f-ink),var(--f-ink));
  background-size:70% 1.4cqw;background-repeat:no-repeat;background-position:50% 22%,50% 50%,50% 78%}
.wf-phone .wf-edge{height:2cqw}
.wf-phone .wf-hero{grid-template-columns:1fr;gap:7cqw;padding:9cqw 7cqw 7cqw}
.wf-phone .wf-copy{gap:3.2cqw}
.wf-phone .wf-h{height:7.4cqw;border-radius:1.4cqw}
.wf-phone .wf-l{height:2.6cqw}
.wf-phone .wf-l:nth-child(4){margin-top:2.6cqw}
.wf-phone .wf-btns{margin-top:4cqw}
.wf-phone .wf-btn{width:100%;height:11cqw;border-radius:2.6cqw}
.wf-phone .wf-ghost{display:none}
.wf-phone .wf-panel{aspect-ratio:16/11;border-radius:4cqw;background-size:5cqw 5cqw}
.wf-phone .wf-mark{width:20cqw;height:20cqw;margin:-10cqw 0 0 -10cqw}
.wf-phone .wf-cards{grid-template-columns:1fr;padding:0 7cqw}
.wf-phone .wf-card{height:30cqw;border-radius:4cqw}
.wf-callbar{position:absolute;left:0;right:0;bottom:0;height:15cqw;background:var(--f-accent)}
.wf-callbar::after{content:"";position:absolute;left:30%;right:30%;top:50%;height:2.6cqw;margin-top:-1.3cqw;border-radius:2cqw;
  background:color-mix(in srgb,#FFFFFF 80%,var(--f-accent))}

/* The ownership panel rides over the art's lower left corner. */
.own-card{position:relative;z-index:2;width:min(380px,76%);margin:-24% 0 0 -8%;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:20px;padding:22px 24px 12px;
  box-shadow:0 36px 64px -36px rgba(18,32,25,.55),0 2px 6px -2px rgba(18,32,25,.1)}
.own-title{margin:0 0 4px;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.own-list{margin:0}
/* A dl group may hold only dt and dd, so the icon sits inside the dt and
   hangs in the row's left padding. */
.own-row{position:relative;padding:14px 0 14px 50px;border-bottom:1px solid var(--np-line)}
.own-row:last-child{border-bottom:0}
.own-row .ico{position:absolute;left:0;top:14px;width:36px;height:36px;padding:7px;border-radius:10px;
  background:var(--lp-tint);color:var(--np-accent)}
.own-row dt{font-size:16px;font-weight:800}
.own-row dd{margin:2px 0 0;font-size:14.5px;line-height:1.5;color:var(--np-ink-muted)}

/* Proof strip: the lead cell set large, three cells ruled beside it. */
.lp .strip{padding:${fluid(40, 64)} 0;background:
  radial-gradient(700px 300px at 0% 0%,rgba(207,224,214,.08),transparent 70%),var(--np-ink)}
.stats{list-style:none;padding:0;margin:0;display:grid;grid-template-columns:minmax(0,1.9fr) repeat(3,minmax(0,1fr));align-items:start}
.stats li{display:flex;flex-direction:column;gap:6px;padding:4px 28px;border-left:1px solid rgba(207,224,214,.2)}
.stats .stat-lead{padding-left:0;border-left:0}
.stat-figure{color:var(--np-surface);margin:0;font-size:${fluid(23, 28)};line-height:1.12;letter-spacing:-.012em;text-wrap:balance}
.stats .stat-lead .stat-figure{font-size:${fluid(34, 48)};letter-spacing:-.02em}
.stat-caption{color:var(--np-inverse);font-size:14px}
.stats-disclosure{margin-top:32px;padding-top:20px;border-top:1px solid rgba(207,224,214,.16);color:var(--np-inverse);max-width:none}

/* What you get. */
.get-grid{list-style:none;margin:0;padding:0;display:grid;gap:18px;grid-template-columns:repeat(auto-fit,minmax(196px,1fr))}
.get-card{background:var(--np-surface);border:1px solid var(--np-line);border-radius:20px;padding:28px 26px 30px;
  display:flex;flex-direction:column;gap:10px;box-shadow:var(--lp-card)}
.get-card .ico,.get-ladder .ico{width:48px;height:48px;padding:12px;border-radius:14px;background:var(--lp-tint);color:var(--np-accent)}
.get-card .ico{margin-bottom:10px}
.get-lead{margin:0;font-size:18px;line-height:1.4;font-weight:700;letter-spacing:-.005em}
.get-rest{margin:0;font-size:15px;line-height:1.55;color:var(--np-ink-muted)}
.get-ladder{margin-top:24px;display:flex;gap:18px;align-items:center;background:var(--np-surface-alt);
  border:1px solid var(--np-line);border-radius:20px;padding:20px 24px}
.get-ladder-ship{margin:0 0 4px;font-size:16.5px;font-weight:700;line-height:1.5}

/* The theme showcase: a full-bleed band of five cards. Skipped from layout
   until it is near the screen, which also keeps the four specimen faces off
   the first load. */
.lp .showcase{background:var(--np-surface-alt);border-block:1px solid var(--np-line);padding:${fluid(40, 72)} 0;
  content-visibility:auto;contain-intrinsic-size:auto 640px}
.th-row{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:18px}
.th-card{min-width:0;display:flex;flex-direction:column;gap:12px;padding:10px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:20px;box-shadow:var(--lp-card)}
.th-screen{position:relative;height:208px;overflow:hidden;border-radius:12px;background:var(--surface);color:var(--ink);
  box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--ink) 12%,transparent)}
.th-screen i{display:block}
.th-head{height:26px;display:flex;align-items:center;gap:6px;padding:0 10px;border-bottom:1px solid var(--line)}
.th-brand{width:12px;height:12px;border-radius:var(--th-radius);background:var(--accent)}
.th-nav{width:16px;height:3px;border-radius:2px;background:color-mix(in srgb,var(--ink) 34%,transparent)}
.th-nav:nth-child(2){margin-left:auto}
.th-edge{height:var(--edge-h);background:var(--edge)}
.th-hero{position:relative;display:grid;grid-template-columns:minmax(0,1fr) 36%;gap:10px;align-items:center;padding:12px 10px}
.th-copy{display:flex;flex-direction:column;gap:6px;min-width:0}
.th-aa{display:block;height:44px;font-family:var(--th-font);font-weight:var(--th-weight);font-size:44px;line-height:1;
  letter-spacing:-.02em;color:var(--ink);white-space:nowrap}
.th-aa::before{content:"Aa"}
.th-l{height:3px;border-radius:2px;background:color-mix(in srgb,var(--ink-muted) 60%,transparent)}
.th-l:nth-child(2){width:92%}.th-l:nth-child(3){width:64%}
.th-btn{width:52px;height:13px;margin-top:4px;border-radius:var(--th-radius);background:var(--accent)}
.th-panel{height:74px;border-radius:var(--th-radius);background-color:var(--surface-alt);background-image:var(--texture);
  background-size:var(--texture-size);color:var(--ink)}
.th-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;padding:0 10px}
.th-list i{height:30px;border:1px solid var(--line);border-radius:var(--th-radius);background:var(--surface)}
.th-meta{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:0 6px 4px}
.th-name{margin:0;font-size:15px;font-weight:800;letter-spacing:-.005em}
.th-swatches{display:flex;padding-left:4px}
.sw{width:18px;height:18px;margin-left:-5px;border-radius:50%;box-shadow:0 0 0 2px var(--np-surface),inset 0 0 0 1px rgba(18,32,25,.2)}
.sw-ink{background:var(--ink)}.sw-accent{background:var(--accent)}.sw-surface-alt{background:var(--surface-alt)}.sw-line{background:var(--line)}
${SHOWCASE.map(showcaseVars).join("\n")}
/* Ironwood: the hazard rule brackets the hero down its left, stacked hero, numbered list. */
.th-ironwood .th-hero{grid-template-columns:1fr;padding-left:calc(10px + var(--edge-h) + 6px)}
.th-ironwood .th-hero::before{content:"";position:absolute;left:0;top:0;bottom:0;width:var(--edge-h);background:var(--edge)}
.th-ironwood .th-panel{display:none}
.th-ironwood .th-list i{border-width:var(--th-border) 0 0;border-color:var(--accent);background:var(--surface-alt)}
/* Heritage: the crest centred over an inverted, centred hero. */
.th-heritage .th-head{justify-content:center;height:30px}
.th-heritage .th-nav{display:none}
.th-heritage .th-brand{width:14px;height:14px;border-radius:50%;box-shadow:0 0 0 2px var(--surface),0 0 0 3px var(--accent)}
.th-heritage .th-hero{grid-template-columns:1fr;background:var(--accent);padding:14px 10px 16px}
.th-heritage .th-copy{align-items:center}
.th-heritage .th-aa{color:var(--accent-ink)}
.th-heritage .th-l{background:color-mix(in srgb,var(--accent-ink) 55%,transparent)}
.th-heritage .th-btn{background:var(--accent-ink)}
.th-heritage .th-panel{display:none}
.th-heritage .th-list{margin-top:10px}
.th-heritage .th-list i{box-shadow:0 0 0 2px var(--surface),0 0 0 3px var(--line)}
/* Harbor: split header and hero, a ruled sheet in the panel, a ruled list. */
.th-harbor .th-list{grid-template-columns:1fr;gap:0}
.th-harbor .th-list i{height:11px;border-width:0 0 1px;border-radius:0;background:none}
/* Dispatch: an ink rail for a header, the hero as a framed notice, a table. */
.th-dispatch .th-head{background:var(--ink);border-color:var(--ink)}
.th-dispatch .th-nav{background:color-mix(in srgb,var(--surface) 55%,transparent)}
.th-dispatch .th-copy{padding:8px;border:var(--th-border) solid var(--ink);background:var(--surface);
  box-shadow:4px 4px 0 color-mix(in srgb,var(--ink) 16%,transparent)}
.th-dispatch .th-aa{font-size:38px;height:38px}
.th-dispatch .th-list{grid-template-columns:1fr;gap:0}
.th-dispatch .th-list i{height:11px;border-width:1px 0 0;border-radius:0;background:none}
.th-dispatch .th-list i:nth-child(odd){background:var(--surface-alt)}
/* Foundry: the corner glow, a lifted dot-grid panel, soft cards. */
.th-foundry .th-hero{background:radial-gradient(125% 92% at 6% -22%,color-mix(in srgb,var(--accent) 11%,var(--surface)) 0%,var(--surface) 64%)}
.th-foundry .th-panel{box-shadow:0 1px 2px rgba(16,24,20,.06),0 12px 24px -12px rgba(16,24,20,.3)}
.th-foundry .th-list i{box-shadow:0 8px 14px -10px rgba(16,24,20,.35)}

/* How it works: a drawn timeline joining four numbered cards. */
.how-steps{list-style:none;margin:0;padding:0;display:grid;gap:20px;grid-template-columns:repeat(4,minmax(0,1fr));position:relative}
.how-steps::before{content:"";position:absolute;left:48px;right:48px;top:50px;height:2px;
  background:repeating-linear-gradient(90deg,rgba(18,104,76,.4) 0 8px,transparent 8px 14px)}
.how-step{position:relative;background:var(--np-surface);border:1px solid var(--np-line);border-radius:20px;padding:26px 24px 28px;
  display:flex;flex-direction:column;gap:10px;box-shadow:var(--lp-card)}
.lp .how-step .np-step-num{width:48px;height:48px;font-size:19px;border-radius:14px;box-shadow:0 0 0 6px var(--np-surface)}
.how-step .np-h3{margin-top:10px;font-size:19px}
.how-body{margin:0;font-size:15px;line-height:1.55;color:var(--np-ink-muted)}

/* Pricing, on the alternate surface so the cards lift off it. The ladder is
   shared with /claim and /account; everything here is scoped to #pricing. */
.lp #pricing{background:var(--np-surface-alt);border-top:1px solid var(--np-line)}
#pricing .ladder-line{max-width:none;margin-bottom:24px;padding:16px 20px;background:var(--np-surface);
  border:1px solid var(--np-line);border-left:4px solid var(--np-accent);border-radius:14px}
#pricing .tiers{gap:20px}
#pricing .tier{padding:28px 26px;border:1px solid var(--np-line);border-radius:22px;background:var(--np-surface);box-shadow:var(--lp-card)}
#pricing .tier .np-h3{font-size:13px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--np-accent)}
#pricing .tier .price{font-size:${fluid(38, 50)};line-height:1;letter-spacing:-.025em;padding:6px 0 18px;border-bottom:1px solid var(--np-line)}
#pricing .tier .terms{padding-top:6px}
#pricing .tier .summary{font-size:14.5px;line-height:1.55}
#pricing .tier a.np-btn{margin-top:16px;min-height:52px;border-radius:12px}
#pricing .footer{margin-top:22px}

/* The refusals, on ink. */
.will-not{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 56px}
.will-not li{display:flex;gap:16px;align-items:flex-start;padding:18px 0;border-top:1px solid rgba(207,224,214,.18)}
.will-not .ico{width:40px;height:40px;padding:9px;border-radius:12px;background:rgba(207,224,214,.1);color:var(--np-inverse)}
.will-not p{margin:0;padding-top:8px;font-size:16.5px;line-height:1.5;color:var(--np-surface)}
.lp #will-not .sec-title{color:var(--np-surface)}

/* Questions: a native accordion. */
.faq-grid{display:grid;grid-template-columns:minmax(0,.8fr) minmax(0,1.6fr);gap:24px 64px;align-items:start}
.faq{border-top:1px solid var(--np-line)}
.faq-grid .sec-title{position:sticky;top:104px}
.faq-item{border-bottom:1px solid var(--np-line)}
.faq-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;
  gap:20px;padding:22px 4px;min-height:44px}
.faq-item summary::-webkit-details-marker{display:none}
.faq-item summary::after{content:"";flex:0 0 auto;width:32px;height:32px;border-radius:50%;border:1.5px solid var(--np-line);
  background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat,
  linear-gradient(var(--np-accent),var(--np-accent)) center/2px 12px no-repeat;transition:transform .2s ease}
.faq-item[open] summary::after{background:linear-gradient(var(--np-accent),var(--np-accent)) center/12px 2px no-repeat;
  border-color:var(--np-accent)}
.faq-item summary:hover .faq-q{color:var(--np-accent)}
.faq-q{font-size:18px;font-weight:700;line-height:1.4}
.faq-a{padding:0 52px 24px 4px;max-width:70ch;color:var(--np-ink-muted);line-height:1.6}
.faq-a p{margin:0 0 10px}
.faq-a p:last-child{margin-bottom:0}
.qa-exit{padding-left:12px;border-left:2px solid var(--np-line)}

/* The ask, on ink, with the form as a raised panel. */
.lp #get-started{background:radial-gradient(800px 420px at 100% 0%,rgba(207,224,214,.1),transparent 65%),var(--np-ink)}
.ask-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,460px);gap:36px 80px;align-items:center}
.ask .np-h1{margin:10px 0 14px;color:var(--np-surface);font-family:var(--lp-font);font-weight:800;font-size:var(--lp-title);
  line-height:1.08;letter-spacing:-.018em;word-spacing:.03em}
.ask .np-lead{max-width:40ch}
.interest-form{background:rgba(251,250,245,.05);border:1px solid rgba(207,224,214,.22);border-radius:24px;padding:30px;
  box-shadow:0 40px 80px -40px rgba(0,0,0,.6)}
.interest-form .np-input{min-height:50px;border-radius:10px}
.interest-form .np-btn{min-height:54px;border-radius:12px;font-size:17px}
.fine{margin-top:14px}
.np-section.on-ink .fine a{color:var(--np-surface);font-weight:700;text-decoration:underline}
.interest-sent{grid-column:1/-1;max-width:52ch}
.interest-sent .np-h1{margin:10px 0 12px;color:var(--np-surface);font-family:var(--lp-font);font-weight:800;font-size:var(--lp-title);letter-spacing:-.018em}

/* Band tones with section 13 and 12.9 in: surface, ink, surface, alt,
   surface, alt, surface, ink, alt, ink, surface, alt (about), surface
   (questions), ink. No two neighbours match. */
.lp #what-you-get,.lp #about{background:var(--np-surface-alt)}
.lp #about{border-top:1px solid var(--np-line)}

/* 12.9 the founder note: a letter, not a feature card. One column, the
   heading set small, the words at reading size, the signature ruled off. */
.about-card{max-width:720px;margin:0 auto;padding:${fluid(28, 48)} ${fluid(24, 52)};background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:22px;box-shadow:var(--lp-card)}
.about-title{margin:0 0 18px;font-size:13px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--np-accent)}
.about-note{margin:0;font-size:${fluid(18, 21)};line-height:1.65;color:var(--np-ink);max-width:56ch;text-wrap:pretty}
.about-sign{display:flex;align-items:center;gap:14px;margin:26px 0 0;font-family:var(--lp-font);font-weight:800;
  font-size:${fluid(17, 19)};letter-spacing:-.005em}
.about-sign::before{content:"";flex:0 0 auto;width:36px;height:2px;border-radius:2px;background:var(--np-accent)}
#what-you-get .get-ladder{background:var(--np-surface)}
.tile{display:inline-flex;flex:0 0 auto;width:48px;height:48px;padding:12px;border-radius:14px;background:var(--lp-tint);color:var(--np-accent)}
.tile .ico{width:24px;height:24px}

/* 13.2 who we build for: five packs, the pack's own trade mark on each. */
.who-grid{list-style:none;margin:0;padding:0;display:grid;gap:16px;grid-template-columns:repeat(5,minmax(0,1fr))}
.who-card{display:flex;flex-direction:column;gap:10px;padding:24px 22px 26px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:20px;box-shadow:var(--lp-card)}
.who-card .tile{margin-bottom:8px}
.who-kinds{margin:0;font-size:16.5px;line-height:1.4;font-weight:800;letter-spacing:-.005em}
.who-site{margin:0;font-size:14.5px;line-height:1.55;color:var(--np-ink-muted)}

/* 13.4 listing and website: two things, side by side, then the refusal. */
.ls-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
.ls-card{padding:30px 30px 32px;border:1px solid var(--np-line);border-radius:22px;background:var(--np-surface);box-shadow:var(--lp-card)}
.ls-card .ico{width:48px;height:48px;padding:12px;border-radius:14px;background:var(--lp-tint);color:var(--np-accent);margin-bottom:16px}
.ls-card .np-h3{margin:0 0 10px;font-size:21px}
.ls-card p{margin:0 0 10px;font-size:15.5px;line-height:1.6;color:var(--np-ink-muted)}
.ls-card p:last-child{margin-bottom:0}
.ls-card .ls-strong{color:var(--np-ink);font-weight:700}
.ls-note{display:flex;align-items:center;gap:14px;margin-top:20px;padding:16px 20px;border-radius:16px;
  background:var(--np-surface-alt);border:1px solid var(--np-line)}
.ls-note .ico{width:40px;height:40px;padding:9px;border-radius:12px;background:var(--np-surface);color:var(--np-accent)}
.ls-note p{margin:0;font-weight:700;font-size:16px}

/* 13.3 captions under the cards. */
.th-caption{margin:0;padding:0 6px 6px;font-size:13.5px;line-height:1.5;color:var(--np-ink-muted)}

/* 13.5 checked, on ink, with 13.7 as the panel beside it. */
.chk-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(0,.95fr);gap:40px 72px;align-items:start}
.lp #checked .sec-title{color:var(--np-surface)}
.chk-rows{list-style:none;margin:0;padding:0;display:grid;gap:0}
.chk-row{display:grid;grid-template-columns:250px minmax(0,1fr);gap:4px 28px;align-items:baseline;padding:22px 0;
  border-top:1px solid rgba(207,224,214,.18)}
.chk-row:last-child{border-bottom:1px solid rgba(207,224,214,.18)}
.chk-figure{margin:0;font-family:var(--lp-font);font-weight:800;font-size:${fluid(34, 46)};line-height:1;letter-spacing:-.02em;color:var(--np-surface);white-space:nowrap}
.chk-caption{margin:0;font-size:15.5px;line-height:1.5;color:var(--np-inverse)}
.chk-designs{grid-column:2;list-style:none;margin:10px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.chk-designs li{display:inline-flex;align-items:center;gap:8px;padding:5px 10px;border:1px solid rgba(207,224,214,.24);border-radius:999px;font-size:13px}
.chk-design{color:var(--np-inverse)}
.chk-score{color:var(--np-surface);font-weight:800}
.chk-note{margin-top:20px;display:flex;flex-wrap:wrap;gap:4px 16px;font-size:13.5px;line-height:1.55;color:var(--np-inverse)}
.chk-note p{margin:0}
.chk-note time{color:var(--np-surface);font-weight:700}
.chk-away{padding:28px;border-radius:22px;background:rgba(251,250,245,.05);border:1px solid rgba(207,224,214,.2)}
.chk-away .np-h3{margin:0 0 8px;color:var(--np-surface);font-size:21px}
.chk-away ul{list-style:none;margin:0;padding:0}
.chk-away li{display:flex;gap:14px;align-items:flex-start;padding:14px 0;border-bottom:1px solid rgba(207,224,214,.16)}
.chk-away li .ico{width:36px;height:36px;padding:7px;border-radius:10px;background:rgba(207,224,214,.1);color:var(--np-inverse)}
.chk-away li p{margin:0;padding-top:6px;font-size:15.5px;line-height:1.5;color:var(--np-surface)}
.chk-close{margin:16px 0 0;font-weight:700;color:var(--np-surface);font-size:15.5px}

/* 13.6 questions to ask anyone. */
.ask-list{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:20px}
.ask-item{position:relative;padding:26px 28px 28px 28px;border:1px solid var(--np-line);border-radius:20px;background:var(--np-surface);box-shadow:var(--lp-card)}
.ask-item::before{content:"";position:absolute;left:0;top:26px;bottom:26px;width:4px;border-radius:0 4px 4px 0;background:var(--np-accent)}
.ask-q{margin:0 0 10px;font-family:var(--lp-font);font-weight:800;font-size:${fluid(19, 22)};line-height:1.25;letter-spacing:-.01em}
.ask-a{margin:0;font-size:15.5px;line-height:1.6;color:var(--np-ink-muted)}

@media (max-width:1060px){
  .who-grid{grid-template-columns:repeat(6,minmax(0,1fr))}
  .who-card{grid-column:span 2}
  .who-card:nth-child(n+4){grid-column:span 3}
  .chk-grid{grid-template-columns:1fr}
}
@media (max-width:760px){
  .ls-grid,.ask-list{grid-template-columns:1fr}
}
@media (max-width:640px){
  .who-grid{grid-template-columns:1fr;gap:12px}
  .who-card,.who-card:nth-child(n+4){grid-column:auto;display:grid;grid-template-columns:48px minmax(0,1fr);column-gap:16px;row-gap:4px;padding:18px}
  .who-card .tile{grid-row:1/span 2;margin:0}
  .who-kinds,.who-site{grid-column:2}
  .ls-card{padding:22px 20px}
  .chk-row{grid-template-columns:1fr;gap:8px;padding:18px 0}
  .chk-designs{grid-column:1}
  .chk-away{padding:20px}
  .ask-item{padding:20px 20px 22px 24px}
  .ask-item::before{top:20px;bottom:20px}
}

/* Motion, transform only, never opacity (docs/05 5.2.6), and only for a
   reader who has not asked for less. The hero's two floating pieces settle
   once on load; below the fold, cards rise as they enter on a scroll-driven
   timeline, so nothing moves while the page is loading. */
@media screen and (prefers-reduced-motion:no-preference){
  .hv-phone{animation:lp-settle .9s cubic-bezier(.2,.7,.2,1) .1s both}
  .hero-visual .own-card{animation:lp-settle .9s cubic-bezier(.2,.7,.2,1) .22s both}
  .hv-laptop .wf-h{animation:lp-draw .8s cubic-bezier(.2,.7,.2,1) both}
  .hv-laptop .wf-h:nth-child(2){animation-delay:.08s}.hv-laptop .wf-h:nth-child(3){animation-delay:.16s}
  @supports (animation-timeline:view()){
    .get-card,.th-card,.how-step,#pricing .tier,.who-card,.ls-card,.ask-item,.about-card{animation:lp-rise linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
  }
}
@keyframes lp-settle{from{transform:translateY(22px)}to{transform:none}}
@keyframes lp-draw{from{transform:scaleX(.12)}to{transform:none}}
@keyframes lp-rise{from{transform:translateY(28px)}to{transform:none}}

@media (max-width:1060px){
  .th-row{grid-template-columns:repeat(6,minmax(0,1fr))}
  .th-card{grid-column:span 2}
  .th-card:nth-child(n+4){grid-column:span 3}
  .how-steps{grid-template-columns:repeat(2,minmax(0,1fr))}
  .how-steps::before{display:none}
  .stats{grid-template-columns:repeat(3,minmax(0,1fr));row-gap:28px}
  .stats .stat-lead{grid-column:1/-1;padding-bottom:24px;border-bottom:1px solid rgba(207,224,214,.2)}
  .stats li:nth-child(2){padding-left:0;border-left:0}
}
@media (max-width:900px){
  .hero-grid{grid-template-columns:1fr;gap:40px}
  .hero-visual{max-width:600px}
  .sec-head,.faq-grid,.ask-grid{grid-template-columns:1fr}
  .sec-head{gap:14px}
  .faq-grid .sec-title{margin-bottom:4px;position:static}
  .will-not{grid-template-columns:1fr}
}
@media (max-width:640px){
  .np-header-row,.np-footer-row,.lp .np-container{padding-left:20px;padding-right:20px}
  .hero-eyebrow{border-radius:14px;align-items:flex-start;font-size:10.5px}
  .hero-eyebrow::before{margin-top:3px}
  .hero-ask{flex-direction:column;align-items:stretch}
  .hero-cta{width:100%}
  .hero-price{max-width:none}
  .own-card{width:calc(100% - 12px);margin:-14% 0 0 12px;padding:16px 18px 6px}
  .hv-laptop{width:84%}
  .hv-phone{width:30%}
  .hero-art{aspect-ratio:560/400}
  .stats{grid-template-columns:1fr;row-gap:0}
  .stats li,.stats li:nth-child(2){padding:16px 0;border-left:0;border-bottom:1px solid rgba(207,224,214,.2)}
  .stats li:last-child{border-bottom:0;padding-bottom:0}
  .stats .stat-lead{padding-top:0}
  .th-row{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
  .th-card,.th-card:nth-child(n+4){grid-column:auto}
  .th-card:last-child{grid-column:1/-1}
  .th-screen{height:184px}
  .th-aa{font-size:36px;height:36px}
  .th-meta{flex-direction:column;align-items:flex-start;gap:8px}
  .th-card:last-child .th-meta{flex-direction:row;align-items:center}
  .interest-form{padding:20px}
  .faq-q{font-size:16.5px}
  .faq-a{padding-right:4px}
  /* On a phone the icon and the number sit beside the words, not above
     them, so a card is as tall as its text. */
  .get-grid{gap:12px}
  .get-card{display:grid;grid-template-columns:48px minmax(0,1fr);column-gap:16px;row-gap:4px;padding:18px}
  .get-card .ico{grid-row:1/span 2;margin:0}
  .get-lead,.get-rest{grid-column:2}
  .get-lead{font-size:16.5px}
  .get-ladder{align-items:flex-start;padding:18px}
  .how-steps{grid-template-columns:1fr;gap:12px}
  .how-step{display:grid;grid-template-columns:48px minmax(0,1fr);column-gap:16px;row-gap:6px;padding:18px}
  .how-step .np-step-num{grid-row:1/span 4}
  .how-step .np-h3{margin-top:12px}
  .how-step .how-body{grid-column:2}
  #pricing .tier{padding:22px 20px}
}
`);
