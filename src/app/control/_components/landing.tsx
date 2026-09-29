import type { ReactNode } from "react";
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
} from "./landing-copy";
import { liveCheckoutWouldOpen, photoLinkShips, type LandingState } from "./landing-conditions";
import { TierLadder } from "./tier-ladder";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./site-chrome";

/**
 * The control host's landing page, v2 (docs/copy-funnel-spec.md section 12),
 * built only from the lines pinned in docs/03 "Ruling 2026-09-29 (sprint
 * kk3)" plus the constants and by-reference lines that ruling names. Every
 * word comes from `./landing-copy` or an approved constant; this file adds
 * none. A pure view of `LandingState`, so `../page.test.ts` renders every
 * coupling branch.
 *
 * Out on purpose, never a placeholder: the sample row and the hero product
 * shot (FX2, `SAMPLES_GALLERY_APPROVED` false), the founder note (12.9, waits
 * on Brendan), step 4 "You fix what's wrong" (Brendan's email and his
 * correction commitment), FAQ 7 (cancel timing), the tier extras (12.7.1).
 *
 * Server Component, no client JavaScript: the questions are native
 * `<details>`, and every button is a fragment link or a form post.
 */
export function Landing({ state }: { state: LandingState }) {
  const foundation = tierById("foundation");
  const photo = photoLinkShips(state.gate);
  const pay = liveCheckoutWouldOpen(state.gate, state.stripeCheckoutBuilt) ? STEP_PAY_LIVE : STEP_PAY_TEST;
  const [priceLead, priceRest] = splitFirst(heroPriceLine(foundation.priceUsd));

  const deliverables: { icon: IconName; text: string }[] = [
    { icon: "site", text: GET_WEBSITE },
    ...(state.pageSetConfirmed ? [{ icon: "pages" as const, text: GET_PAGES }] : []),
    { icon: "phone", text: state.phoneEveryPageConfirmed ? GET_PHONE_EVERY_PAGE : GET_PHONE_IF_ANY },
    ...(state.qaEveryPageConfirmed ? [{ icon: "check" as const, text: GET_CHECKED }] : []),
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
    { q: FAQ_TIME.q, a: <p>{state.contact ? FAQ_TIME.withAddress : FAQ_TIME.withoutAddress}</p> },
    { q: FAQ_LOCATIONS.q, a: <p>{FAQ_LOCATIONS.a}</p> },
    ...(state.privacyPage && state.termsPage ? [{ q: FAQ_TERMS.q, a: <p>{FAQ_TERMS.a}</p> }] : []),
  ];

  return (
    <>
      <SiteHeader />

      <main>
        {/* 12.3 hero: result first, the price beside the button. No product
            shot until FX2 (a servable, labeled sample). The ownership panel
            sits beside it (12.1, as shipped). */}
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
        <section className="np-section on-ink tight">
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

        {/* 12.6: 8.5 steps 1 and 2 until version L, the pay step by the live
            gate, then after you pay. */}
        <section className="np-section on-alt" id="how-it-works">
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
        contact={state.contact}
        flags={{ samples: state.samplesGallery, terms: state.termsPage, privacy: state.privacyPage }}
      />

      <style>{SITE_CHROME_CSS}</style>
      <style>{LANDING_CSS}</style>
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

const LANDING_CSS = `
.np main section[id]{scroll-margin-top:72px}
.ico{flex:0 0 auto;width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:1.75;
  stroke-linecap:round;stroke-linejoin:round}
.sec-title{margin:0 0 28px;text-wrap:balance}
.sec-head{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.1fr);gap:24px 56px;align-items:end;
  margin-bottom:30px}
.sec-head .sec-title{margin:0}
.sec-lead{max-width:52ch}

/* Hero. A faint accent wash, no image: the words and the price are the
   product until a labeled sample can be shown (FX2). */
.hero{padding:64px 0 72px;background:
  radial-gradient(900px 420px at 88% -10%,rgba(18,104,76,.10),transparent 65%),
  radial-gradient(700px 360px at -10% 110%,rgba(18,104,76,.06),transparent 60%),var(--np-surface)}
.hero-grid{display:grid;grid-template-columns:minmax(0,1.25fr) minmax(320px,.75fr);gap:64px;align-items:center}
.hero-eyebrow{margin-bottom:18px}
.hero-grid h1{margin:0 0 20px;text-wrap:balance;max-width:16ch}
.hero-sub{max-width:46ch;margin-bottom:30px}
.hero-ask{display:flex;align-items:center;gap:18px 22px;flex-wrap:wrap}
.hero-cta{min-width:200px;min-height:54px;font-size:17px;box-shadow:0 10px 24px -12px rgba(18,104,76,.7)}
.hero-price{margin:0;font-size:15px;line-height:1.45;color:var(--np-ink-muted);max-width:30ch}
.hero-price-lead{display:block;font-size:19px;font-weight:800;color:var(--np-ink);letter-spacing:-.01em}
.hero-disclosure{margin-top:18px;max-width:60ch}

.own-card{background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l);
  padding:24px 24px 18px;box-shadow:0 30px 60px -36px rgba(18,32,25,.45),0 2px 6px -2px rgba(18,32,25,.08);
  border-top:4px solid var(--np-accent)}
.own-title{margin:0 0 6px;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.own-list{margin:0}
/* A dl group may hold only dt and dd, so the icon sits inside the dt and
   hangs in the row's left padding. */
.own-row{position:relative;padding:16px 0 16px 38px;border-bottom:1px solid var(--np-line)}
.own-row:last-child{border-bottom:0}
.own-row .ico{position:absolute;left:0;top:17px;color:var(--np-accent)}
.own-row dt{font-size:16px;font-weight:800}
.own-row dd{margin:3px 0 0;font-size:14.5px;line-height:1.5;color:var(--np-ink-muted)}

/* Proof strip, as shipped. */
.stats{list-style:none;padding:0;margin:0;display:grid;gap:22px;grid-template-columns:repeat(3,1fr)}
.stats li{display:flex;flex-direction:column;gap:4px}
.stats .stat-lead{grid-column:1/-1;padding-bottom:20px;border-bottom:1px solid rgba(207,224,214,.28)}
.stats .stat-lead .stat-figure{font-size:var(--np-h1)}
.stat-figure{color:var(--np-surface);margin:0;text-wrap:balance}
.stat-caption{color:var(--np-inverse)}
.stats-disclosure{margin-top:26px;color:var(--np-inverse);max-width:70ch}

/* What you get. */
.get-grid{list-style:none;margin:0;padding:0;display:grid;gap:18px;
  grid-template-columns:repeat(auto-fit,minmax(230px,1fr))}
.get-card{background:var(--np-surface);border:1px solid var(--np-line);border-radius:var(--np-radius-l);
  padding:22px 22px 24px;display:flex;flex-direction:column;gap:10px}
.get-card .ico{width:44px;height:44px;padding:10px;border-radius:12px;background:rgba(18,104,76,.09);
  color:var(--np-accent);margin-bottom:6px}
.get-lead{margin:0;font-size:17px;line-height:1.4;font-weight:700}
.get-rest{margin:0;font-size:15px;line-height:1.55;color:var(--np-ink-muted)}
.get-ladder{margin-top:22px;display:flex;gap:16px;align-items:flex-start;background:var(--np-surface-alt);
  border-left:4px solid var(--np-accent);border-radius:var(--np-radius-m);padding:18px 22px}
.get-ladder .ico{color:var(--np-accent);margin-top:2px}
.get-ladder-ship{margin:0 0 4px;font-size:16px;font-weight:700;line-height:1.5}

/* How it works: four cards across at desktop, a rule joining the numbers. */
.how-steps{list-style:none;margin:0;padding:0;display:grid;gap:18px;grid-template-columns:repeat(4,minmax(0,1fr));
  position:relative}
.how-steps::before{content:"";position:absolute;left:40px;right:40px;top:40px;height:2px;background:var(--np-line)}
.how-step{position:relative;background:var(--np-surface);border:1px solid var(--np-line);
  border-radius:var(--np-radius-l);padding:22px;display:flex;flex-direction:column;gap:10px}
.how-step .np-step-num{width:38px;height:38px;box-shadow:0 0 0 6px var(--np-surface)}
.how-step .np-h3{margin-top:6px}
.how-body{margin:0;font-size:15px;line-height:1.55;color:var(--np-ink-muted)}

/* The refusals, on ink. */
.will-not{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
  gap:0 48px}
.will-not li{display:flex;gap:14px;align-items:flex-start;padding:16px 0;border-top:1px solid rgba(207,224,214,.22)}
.will-not .ico{color:var(--np-inverse);margin-top:1px}
.will-not p{margin:0;font-size:16.5px;line-height:1.5;color:var(--np-surface)}

/* Questions: a native accordion. */
.faq-grid{display:grid;grid-template-columns:300px minmax(0,1fr);gap:24px 56px;align-items:start}
.faq{border-top:1px solid var(--np-line)}
.faq-grid .sec-title{position:sticky;top:96px}
.faq-item{border-bottom:1px solid var(--np-line)}
.faq-item summary{list-style:none;cursor:pointer;display:flex;align-items:center;justify-content:space-between;
  gap:20px;padding:20px 4px;min-height:44px}
.faq-item summary::-webkit-details-marker{display:none}
.faq-item summary::after{content:"";flex:0 0 auto;width:10px;height:10px;margin-right:6px;
  border-right:2px solid var(--np-accent);border-bottom:2px solid var(--np-accent);transform:translateY(-3px) rotate(45deg)}
.faq-item[open] summary::after{transform:translateY(3px) rotate(225deg)}
.faq-item summary:hover .faq-q{color:var(--np-accent)}
.faq-q{font-size:17.5px;font-weight:700;line-height:1.4}
.faq-a{padding:0 4px 22px;max-width:68ch;color:var(--np-ink-muted);line-height:1.6}
.faq-a p{margin:0 0 10px}
.faq-a p:last-child{margin-bottom:0}
.qa-exit{padding-left:12px;border-left:2px solid var(--np-line)}

/* The ask. */
.ask-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,440px);gap:32px 72px;align-items:start}
.ask .np-h1{margin:8px 0 12px;color:var(--np-surface)}
.ask .np-lead{max-width:40ch}
.interest-form{background:rgba(251,250,245,.04);border:1px solid rgba(207,224,214,.22);border-radius:var(--np-radius-l);
  padding:24px}
.fine{margin-top:14px}
.np-section.on-ink .fine a{color:var(--np-surface);font-weight:700;text-decoration:underline}
.interest-sent{grid-column:1/-1;max-width:52ch}
.interest-sent .np-h1{margin:8px 0 10px;color:var(--np-surface)}

@media (max-width:1000px){
  .how-steps{grid-template-columns:repeat(2,minmax(0,1fr))}
  .how-steps::before{display:none}
}
@media (max-width:900px){
  .hero{padding:32px 0 44px}
  .hero-grid{grid-template-columns:1fr;gap:32px}
  .hero-grid h1{max-width:none}
  .sec-head,.faq-grid,.ask-grid{grid-template-columns:1fr}
  .sec-head{gap:12px}
  .faq-grid .sec-title{margin-bottom:4px;position:static}
  .will-not{grid-template-columns:1fr}
}
@media (max-width:640px){
  .np-section{padding:44px 0}
  .sec-title{margin-bottom:20px}
  .hero-ask{flex-direction:column;align-items:stretch}
  .hero-cta{width:100%}
  .hero-price{max-width:none}
  .own-card{padding:18px 18px 10px}
  .how-steps{grid-template-columns:1fr}
  .stats{grid-template-columns:1fr;gap:0}
  .stats li{padding:14px 0;border-bottom:1px solid rgba(207,224,214,.28)}
  .stats li:last-child{border-bottom:0;padding-bottom:0}
  .stats .stat-lead{padding-bottom:14px}
  .interest-form{padding:18px}
  .faq-q{font-size:16.5px}
  /* On a phone the icon and the number sit beside the words, not above
     them, so a card is as tall as its text. */
  .get-grid{gap:12px}
  .get-card{display:grid;grid-template-columns:44px minmax(0,1fr);column-gap:14px;row-gap:4px;padding:16px 18px}
  .get-card .ico{grid-row:1/span 2;margin:0}
  .get-lead,.get-rest{grid-column:2}
  .get-lead{font-size:16px}
  .how-steps{gap:12px}
  .how-step{display:grid;grid-template-columns:38px minmax(0,1fr);column-gap:14px;row-gap:6px;padding:16px 18px}
  .how-step .np-step-num{grid-row:1/span 4}
  .how-step .np-h3{margin-top:7px}
  .how-step .how-body{grid-column:2}
}
`;
