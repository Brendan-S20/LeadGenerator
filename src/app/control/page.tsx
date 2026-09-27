import { tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP, DOMAIN_IF_WE_REGISTER, EXPORT_PROFILE, OFFER_EXPORT_SITE } from "@/lib/render/html";
import { OWN_PANEL_TITLE, PROOF_OWNERSHIP_CELL, RANKINGS_NOTHING_MOVES } from "./_components/landing-copy";
import { TierLadder } from "./_components/tier-ladder";
// Static image imports, not `/public` URLs or `next/image`. A static import
// resolves to a hashed, long-cacheable asset under `/_next/static/` and
// carries its intrinsic width and height, so the layout reserves the box
// before the bytes arrive. (The control host's middleware now passes files in
// `public/brand` and `public/marketing` through unrewritten,
// `isControlPublicAsset`, so a bare `/brand/...` URL would also load; the
// static import is kept for the hash and the intrinsic size.)
import logoLockup from "../../../public/brand/customerready-logo.webp";
import productDesktop from "../../../public/marketing/product-desktop.webp";
import productPhone from "../../../public/marketing/product-phone.webp";

/**
 * The control host root, `/`. Implements `docs/copy-funnel-spec.md` section
 * 8 verbatim: words are growth's, not paraphrased. `src/middleware.ts`
 * rewrites `/` on `CONTROL_DOMAIN` (and `localhost`) to `/control`, which is
 * this file.
 *
 * Server Component, no client JavaScript. The one piece of interactivity the
 * spec calls for, the CTA scrolling to the interest form, is a same-page
 * fragment link (`href="#get-started"`), which needs no script. The
 * anonymous tier-ladder routing (anchor to `#get-started` rather than a real
 * checkout) is the queen's settled call, section 8.4.
 *
 * `?sent=1` renders the confirmation state in place of the form; see
 * `src/app/api/interest/route.ts`, the narrow route that sets it.
 *
 * The priced-surface rule binds this page (docs/03 INV-28, ruling 2026-09-27,
 * sprint gg, items 2, 5, 7 and 8): the tier ladder labels "your own domain"
 * and the profile work Coming, so no line here states either as present. Each
 * domain clause is the conditional `DOMAIN_IF_WE_REGISTER`, imported, and the
 * export pair's site sentence is the offer switch `OFFER_EXPORT_SITE`.
 * `page.test.ts` pins every approved line and asserts the retired ones gone.
 */
export default async function ControlHome({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const { sent } = await searchParams;
  const foundation = tierById("foundation");

  return (
    <>
      <header className="np-header">
        <div className="np-header-row">
          <a href="/" className="np-wordmark" aria-label="CustomerReady, home">
            {/* The staged brand lockup (the CR monogram, dark CUSTOMER, the
                green READY pill), transparent PNG on the light surface. A
                plain img with intrinsic width and height so the row reserves
                its space before the file loads; CSS caps it to the header
                height. Kept as the link to "/". */}
            <img
              src={logoLockup.src}
              alt="CustomerReady"
              width={logoLockup.width}
              height={logoLockup.height}
              className="np-logo"
            />
          </a>
          <a href="/account" className="np-signin">
            Sign in
          </a>
        </div>
      </header>

      <main>
        {/* 8.2 Hero. The headline is the compliance office's (INV-28 ruling,
            sprint gg, item 8): ownership of the site and the profile, which
            are true today, and only the work that ships. Subhead A as
            growth wrote it. */}
        <section className="np-section hero">
          <div className="np-container hero-grid">
            <div className="hero-words">
              <h1 className="np-display">
                The site is yours, and so is your Google profile. We build the site and host it.
              </h1>
              <p className="np-lead">
                No sales call. What this page says is the deal. Month to month, and you can leave
                from your account.
              </p>
              <a className="np-btn np-btn-primary hero-cta" href="#get-started">
                See Yours First
              </a>
            </div>
            {/* The hero's second element is a designed panel, not a stock
                photo and not a decorative glyph: the ownership wedge, stated
                as the three things we never own (8.2, OWN_PANEL_TITLE), so
                the first screen shows the claim rather than dressing it. */}
            <aside className="own-card" aria-label={OWN_PANEL_TITLE}>
              <p className="own-title">{OWN_PANEL_TITLE}</p>
              <dl className="own-list">
                <div className="own-row">
                  <dt>Domain</dt>
                  <dd>{DOMAIN_IF_WE_REGISTER}</dd>
                </div>
                <div className="own-row">
                  <dt>Site</dt>
                  <dd>The pages and the writing. Every photo you send us stays yours.</dd>
                </div>
                <div className="own-row">
                  <dt>Google profile</dt>
                  <dd>Stays yours. We never ask to own it.</dd>
                </div>
              </dl>
            </aside>
          </div>
        </section>

        {/* Product showcase. The strongest image for a product that builds
            websites is the product: a real site rendered by the same pipeline
            that builds a customer's, shown in a browser frame with the phone
            render beside it. Not a stock photo and not a drawn mockup, so the
            visitor judges the actual output. The only text here is the
            browser's own address bar, which is chrome, not a claim; the
            screenshots are optimized webp in public/marketing/. */}
        <section className="np-section on-alt showcase">
          <div className="np-container">
            <div className="showcase-stage">
              <figure className="browser">
                <div className="browser-bar" aria-hidden="true">
                  <span className="browser-dot" />
                  <span className="browser-dot" />
                  <span className="browser-dot" />
                  <span className="browser-url">vandenberg-roofing.customerready.app</span>
                </div>
                <img
                  src={productDesktop.src}
                  alt="A finished CustomerReady site for a roofing business, shown on a laptop"
                  width={productDesktop.width}
                  height={productDesktop.height}
                  className="browser-shot"
                />
              </figure>
              <figure className="phone" aria-hidden="true">
                <img
                  src={productPhone.src}
                  alt=""
                  width={productPhone.width}
                  height={productPhone.height}
                  className="phone-shot"
                />
              </figure>
            </div>
          </div>
        </section>

        {/* 8.3 Proof strip, in wedge order: ownership, no sales call,
            cancel, price last. The deleted fifth cell (7 business days /
            full export) is not coming back: that number belongs beside its
            own sentence, in 8.6. */}
        <section className="np-section on-ink tight">
          <div className="np-container">
            <ul className="stats">
              <li className="stat-lead">
                <p className="np-h2 stat-figure">{PROOF_OWNERSHIP_CELL.figure}</p>
                <p className="np-small stat-caption">{PROOF_OWNERSHIP_CELL.caption}</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">No sales call</p>
                <p className="np-small stat-caption">You never have to talk to anyone.</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">Cancel anytime</p>
                <p className="np-small stat-caption">No notice period, no penalty.</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">${foundation.priceUsd}/mo</p>
                <p className="np-small stat-caption">to start. No setup fee.</p>
              </li>
            </ul>
            <p className="np-disclosure stats-disclosure">{DISCLOSURE_GBP}</p>
          </div>
        </section>

        {/* 8.4 Tier ladder */}
        <section className="np-section" id="pricing">
          <div className="np-container">
            <p className="np-eyebrow">Pricing</p>
            <TierLadder anchorTo="#get-started" />
          </div>
        </section>

        {/* 8.5 How it works */}
        <section className="np-section on-alt">
          <div className="np-container np-split">
            <p className="np-eyebrow split-head">How it works</p>
            <ol className="np-steps how-it-works">
              <li className="np-step">
                <span className="np-step-num">1</span>
                <div>
                  <h3 className="np-h3">We build it first.</h3>
                  <p className="np-body">
                    We put together a real site for your business, before anyone talks to you.
                  </p>
                </div>
              </li>
              <li className="np-step">
                <span className="np-step-num">2</span>
                <div>
                  <h3 className="np-h3">You look at the work.</h3>
                  <p className="np-body">
                    You get a private link. Nothing about it is public, nothing is charged. You are
                    judging a finished site, not a proposal and not a promise about one.
                  </p>
                </div>
              </li>
              <li className="np-step">
                <span className="np-step-num">3</span>
                <div>
                  {/* INV-28 ruling, sprint gg, item 5: "goes live" returns to
                      this step only in the commit that makes a paid site
                      public at purchase. */}
                  <h3 className="np-h3">It&apos;s yours when you say so.</h3>
                  <p className="np-body">
                    Like it, pick a plan, and it&apos;s yours. {DOMAIN_IF_WE_REGISTER} Don&apos;t like
                    it, close the tab. Nothing happens either way.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* 8.6 Three questions. The retired "twelve-month contract"
            question is gone for good: it put the refuted claim on the page
            wearing a question mark. The third answer argues against
            switching today on purpose, which is what makes the first two
            believable. The export pair renders profile first, as two
            sentences, never merged. */}
        <section className="np-section">
          <div className="np-container np-split">
            <p className="np-eyebrow split-head">Three questions</p>
            <dl className="np-qa">
              <div>
                <dt>Who owns the domain?</dt>
                <dd>
                  {DOMAIN_IF_WE_REGISTER} You can check that at the registrar yourself. If you bring
                  your own, it stays where it is. We never hold it. The site and the writing are
                  yours too, and every photo you send us stays yours.
                </dd>
              </div>
              <div>
                <dt>What if I cancel?</dt>
                <dd>
                  {/* INV-28 ruling, sprint gg, item 2, proposal A: the
                      withdrawn "you keep ... everything on the site" sweep
                      does not come back until INV-29 P2 and the export flow
                      exist and the office reviews it again. */}
                  <p>Cancel from your account. No fee, no notice period.</p>
                  <p className="qa-exit">{EXPORT_PROFILE}</p>
                  <p className="qa-exit">{OFFER_EXPORT_SITE}</p>
                </dd>
              </div>
              <div>
                <dt>Will I lose my rankings if I switch to you?</dt>
                <dd>
                  <p>
                    Your Google Business Profile keeps its reviews and its history when the manager
                    changes, because the profile belongs to your business and not to whoever works
                    on it. That is Google&apos;s rule.
                  </p>
                  <p>
                    A website is different: moving a site can cost you search position, and anybody
                    who promises you otherwise is guessing. {RANKINGS_NOTHING_MOVES} If you are
                    mid-term with someone else, the cheapest month to switch is usually the month
                    your term ends.
                  </p>
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* 8.7 The single call to action. One form, no second path: the
            page's only ask, at the bottom of the only argument. */}
        <section className="np-section on-ink" id="get-started">
          {/* `/api/interest` now redirects to `/?sent=1#get-started`, so the
              visitor lands on this section rather than at the top of a long
              page. The register therefore renders here, in place of the
              form, where the fragment puts him. */}
          <div className="np-container np-split">
            {sent === "1" ? <InterestSent /> : <InterestForm />}
          </div>
        </section>
      </main>

      <footer className="np-footer">CustomerReady, a product of The North.</footer>

      <style>{PAGE_CSS}</style>
    </>
  );
}

function InterestForm() {
  return (
    <>
      <div className="split-head ask">
        <p className="np-eyebrow">Get started</p>
        <h2 className="np-h2">Want to see yours?</h2>
        <p className="np-lead">We&apos;ll build your site and send you the link. Free to look.</p>
        <p className="np-body instruction">Tell us your business name and where to send it.</p>
      </div>

      <form className="interest-form" action="/api/interest" method="post">
        <div className="np-field">
          <label htmlFor="businessName">Business name</label>
          <input
            id="businessName"
            name="businessName"
            type="text"
            required
            placeholder="e.g. Vandenberg Roofing"
            className="np-input"
          />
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
          Build My Site
        </button>
        <p className="np-small fine">
          Nobody will call you. No card, no contract. We only use this to send you the link.
        </p>
        <p className="np-small already">
          Already claimed your site? <a href="/account">Sign in</a>
        </p>
      </form>
    </>
  );
}

/**
 * `?sent=1` confirmation. Growth signed the register off in the 2026-09-22
 * re-cut (spec 8.7): the words are theirs now, not a placeholder, and the
 * last sentence is the no-call promise repeated at the one moment a visitor
 * has just handed over a phone-adjacent detail and is wondering.
 */
function InterestSent() {
  return (
    <div className="interest-sent" role="status">
      <p className="np-eyebrow">Sent</p>
      <h2 className="np-h2">Got it.</h2>
      <p className="np-lead">
        We&apos;ll send the link when your site is built. Nobody will call you.
      </p>
      <p className="np-small already">
        Already claimed your site? <a href="/account">Sign in</a>
      </p>
    </div>
  );
}

const PAGE_CSS = `
/* Header logo. Capped to the header height, aspect ratio held by the intrinsic
   width and height on the img, never distorted. Smaller at phone width. */
.np-wordmark{display:inline-flex;align-items:center}
.np-logo{height:30px;width:auto;max-width:62vw;display:block}
@media (max-width:640px){.np-logo{height:26px}}

/* Product showcase. A browser frame holding the real desktop render, with the
   phone render floated at the corner to show the same site is responsive. The
   frame is drawn from product-surface tokens so it belongs to the brand, not a
   generic chrome. */
.showcase{padding-top:20px}
.showcase-stage{position:relative;max-width:960px;margin:0 auto}
.browser{margin:0;border:1px solid var(--np-line);border-radius:12px;overflow:hidden;
  background:var(--np-surface);box-shadow:0 26px 64px -28px rgba(18,32,25,.4)}
.browser-bar{display:flex;align-items:center;gap:8px;padding:10px 14px;
  background:var(--np-surface);border-bottom:1px solid var(--np-line)}
.browser-dot{width:10px;height:10px;border-radius:999px;background:var(--np-line);flex:0 0 auto}
.browser-url{margin-left:8px;flex:1;min-width:0;font-size:12px;color:var(--np-ink-muted);
  background:var(--np-surface-alt);border-radius:999px;padding:5px 14px;text-align:center;
  overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.browser-shot{width:100%;height:auto;display:block}
.phone{position:absolute;right:-6px;bottom:-26px;width:148px;margin:0;
  border:6px solid var(--np-ink);border-radius:24px;overflow:hidden;background:var(--np-ink);
  box-shadow:0 22px 44px -18px rgba(18,32,25,.55)}
.phone-shot{width:100%;height:auto;display:block;border-radius:18px}
@media (max-width:760px){
  .showcase-stage{max-width:520px}
  .phone{display:none}
}

.hero{padding-top:56px}
.hero-grid{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(300px,.8fr);gap:44px;
  align-items:center}
.hero-grid h1{margin:0 0 18px;text-wrap:balance}
.hero-grid .np-lead{margin-bottom:26px;max-width:44ch}
.hero-cta{min-width:220px}

/* The ownership panel. Ink-on-alt, one accent rule down the side, no
   photograph and no glyph: the claim itself, set as a short ledger. */
.own-card{border:1px solid var(--np-line);border-left:4px solid var(--np-accent);
  border-radius:var(--np-radius-l);background:var(--np-surface-alt);padding:20px 22px}
.own-title{margin:0 0 4px;font-size:12px;font-weight:800;letter-spacing:.12em;
  text-transform:uppercase;color:var(--np-accent)}
.own-list{margin:0}
.own-row{padding:14px 0;border-bottom:1px solid var(--np-line)}
.own-row:last-child{border-bottom:0;padding-bottom:2px}
.own-row dt{font-size:15px;font-weight:800;letter-spacing:-.005em}
.own-row dd{margin:2px 0 0;font-size:14px;line-height:1.5;color:var(--np-ink-muted)}

/* Proof strip. Cell one carries the wedge's first rank, so it leads at a
   larger size and on its own line at every width. */
.stats{list-style:none;padding:0;margin:0;display:grid;gap:22px;grid-template-columns:repeat(3,1fr)}
.stats li{display:flex;flex-direction:column;gap:4px}
.stats .stat-lead{grid-column:1/-1;padding-bottom:20px;border-bottom:1px solid rgba(207,224,214,.28)}
.stats .stat-lead .stat-figure{font-size:var(--np-h1)}
.stat-figure{color:var(--np-surface);margin:0;text-wrap:balance}
.stat-caption{color:var(--np-inverse)}
.stats-disclosure{margin-top:26px;color:var(--np-inverse);max-width:70ch}

/* Section head left, section body right, inside the same 1120 container the
   hero and the ladder use. The narrow centred column this replaces put the
   left edge of three sections 120px inboard of every other section on the
   page, which read as an accident at desktop. Collapses to one column at
   900, where a 240px head column would be a stub. */
.np-split{display:grid;grid-template-columns:240px minmax(0,1fr);gap:48px;align-items:start}
.np-split .split-head{padding-top:4px}
/* The ask's head column carries a heading and two lines of copy, not a
   one-word eyebrow, so it gets the width that keeps "Want to see yours?" on
   one line. */
#get-started .np-split{grid-template-columns:340px minmax(0,1fr)}
/* The header is sticky, so the fragment "/?sent=1#get-started" lands with
   the section's first line under it unless the anchor keeps its own room. */
#get-started{scroll-margin-top:8px}
.np-split > *{min-width:0}
.how-it-works{max-width:64ch}
.np-qa{max-width:66ch}
.np-qa dd p{margin:0 0 10px}
.np-qa dd p:last-child{margin-bottom:0}
.qa-exit{padding-left:12px;border-left:2px solid var(--np-line)}
.ask .np-h2{margin:6px 0 10px}
.ask .np-lead{max-width:34ch}
.instruction{margin:12px 0 0;font-weight:600}
.interest-form{max-width:440px}
.fine,.already{margin-top:14px}
.np-section.on-ink .already a{color:var(--np-surface);font-weight:700;text-decoration:underline}
/* The register replaces the form inside the split grid, so it spans both
   columns rather than sitting in the 340px head column. */
.interest-sent{grid-column:1/-1;max-width:52ch}
.interest-sent .np-h2{margin:6px 0 8px}
@media (max-width:900px){
  .hero{padding-top:28px}
  .hero-grid{grid-template-columns:1fr;gap:28px}
  .own-card{padding:16px 18px}
  .hero-cta{width:100%}
  .np-split,#get-started .np-split{grid-template-columns:1fr;gap:20px}
  .np-split .split-head{padding-top:0}
  .ask .np-lead{max-width:46ch}
  .instruction{margin-bottom:0}
}
@media (max-width:640px){
  .stats{grid-template-columns:1fr;gap:0}
  .stats li{padding:14px 0;border-bottom:1px solid rgba(207,224,214,.28)}
  .stats li:last-child{border-bottom:0;padding-bottom:0}
  .stats .stat-lead{padding-bottom:14px}
}
`;
