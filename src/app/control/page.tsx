import { tierById } from "@/lib/providers/billing";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { LADDER_FOOTER } from "@/app/_lib/accounts/copy";
import { TierLadder } from "./_components/tier-ladder";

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
          <a href="/" className="np-wordmark">
            Northlight
          </a>
          <a href="/account" className="np-signin">
            Sign in
          </a>
        </div>
      </header>

      <main>
        {/* 8.2 Hero */}
        <section className="np-section hero">
          <div className="np-container hero-grid">
            <div>
              <h1 className="np-display">
                Your website, your Google profile, your reviews. One company.
              </h1>
              <p className="np-lead">
                Built and run by one team, month to month. No twelve-month contract, no sales call
                to get started.
              </p>
              <a className="np-btn np-btn-primary" href="#get-started">
                Get My Free Preview
              </a>
            </div>
            <div className="hero-mark" aria-hidden="true">
              <span className="hero-mark-glyph">N</span>
            </div>
          </div>
        </section>

        {/* 8.3 Proof strip */}
        <section className="np-section on-ink tight">
          <div className="np-container">
            <ul className="np-grid np-grid-4 stats">
              <li>
                <p className="np-h2 stat-figure">${foundation.priceUsd}/mo</p>
                <p className="np-small stat-caption">to start. No setup fee.</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">Cancel anytime</p>
                <p className="np-small stat-caption">No notice period, no penalty.</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">You own it</p>
                <p className="np-small stat-caption">Domain, site, and profile are yours.</p>
              </li>
              <li>
                <p className="np-h2 stat-figure">7 business days</p>
                <p className="np-small stat-caption">how long a full export takes if you ever leave</p>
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
          <div className="np-container-narrow">
            <p className="np-eyebrow">How it works</p>
            <ol className="np-steps how-it-works">
              <li className="np-step">
                <span className="np-step-num">1</span>
                <div>
                  <h3 className="np-h3">We build it first.</h3>
                  <p className="np-body">
                    We put together a real site for your business, before you talk to anyone.
                  </p>
                </div>
              </li>
              <li className="np-step">
                <span className="np-step-num">2</span>
                <div>
                  <h3 className="np-h3">You see it free.</h3>
                  <p className="np-body">
                    You get a private link. Nothing about it is public. Nothing is charged.
                  </p>
                </div>
              </li>
              <li className="np-step">
                <span className="np-step-num">3</span>
                <div>
                  <h3 className="np-h3">It goes live when you say so.</h3>
                  <p className="np-body">
                    Like it, pick a plan, and it goes live under your name. Don&apos;t like it, close
                    the tab. Nothing happens either way.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>

        {/* 8.6 Two questions */}
        <section className="np-section">
          <div className="np-container-narrow">
            <p className="np-eyebrow">Two questions</p>
            <dl className="np-qa">
              <div>
                <dt>What if I cancel?</dt>
                <dd>
                  You keep the domain, the Google Business Profile, and everything on the site as
                  it stands that day. No fee, no notice period. Ask and we send a full copy within
                  seven business days.
                </dd>
              </div>
              <div>
                <dt>Is this a twelve-month contract?</dt>
                <dd>
                  No. Month to month, from day one. Cancel from your account any time, no notice
                  period, no penalty.
                </dd>
              </div>
            </dl>
          </div>
        </section>

        {/* 8.7 The single call to action */}
        <section className="np-section on-ink" id="get-started">
          <div className="np-container-narrow">
            {sent === "1" ? <InterestSent /> : <InterestForm />}
          </div>
        </section>
      </main>

      <footer className="np-footer">Northlight, a product of The North.</footer>

      <style>{PAGE_CSS}</style>
    </>
  );
}

function InterestForm() {
  return (
    <>
      <p className="np-eyebrow">Get started</p>
      <h2 className="np-h2">Want to see yours?</h2>
      <p className="np-lead">We&apos;ll build your site and send you the link. Free to look.</p>
      <p className="np-body instruction">Tell us your business name and where to send it.</p>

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
        <p className="np-small fine">No card, no contract. We only use this to send you the link.</p>
        <p className="np-small already">
          Already claimed your site? <a href="/account">Sign in</a>
        </p>
      </form>
    </>
  );
}

/**
 * `?sent=1` confirmation. Register and exact words pending growth review
 * (sprint brief, deliverable 1): written to the same plain, direct voice as
 * the rest of the funnel copy, not yet growth's own sign-off.
 */
function InterestSent() {
  return (
    <div className="interest-sent" role="status">
      <p className="np-eyebrow">Sent</p>
      {/* PENDING GROWTH REVIEW: register only, not yet signed off. */}
      <h2 className="np-h2">Got it.</h2>
      <p className="np-lead">Watch your inbox. We&apos;ll send your link as soon as it&apos;s ready.</p>
      <p className="np-small already">
        Already claimed your site? <a href="/account">Sign in</a>
      </p>
    </div>
  );
}

const PAGE_CSS = `
.hero{padding-top:64px}
.hero-grid{display:grid;grid-template-columns:1.6fr 1fr;gap:48px;align-items:center}
.hero-grid h1{margin:10px 0 16px;text-wrap:balance}
.hero-grid .np-lead{margin-bottom:24px;max-width:46ch}
.hero-mark{display:flex;align-items:center;justify-content:center;aspect-ratio:1;max-width:280px;
  border-radius:var(--np-radius-l);border:1px solid var(--np-line);
  background:
    radial-gradient(120% 120% at 20% 15%, rgba(18,104,76,.14), transparent 60%),
    repeating-linear-gradient(135deg, var(--np-line) 0 1px, transparent 1px 18px),
    var(--np-surface-alt)}
.hero-mark-glyph{font-size:88px;font-weight:800;color:var(--np-accent);letter-spacing:-.04em}
.stats{list-style:none;padding:0;margin:0}
.stats li{display:flex;flex-direction:column;gap:4px}
.stat-figure{color:var(--np-surface);margin:0}
.stat-caption{color:var(--np-inverse)}
.stats-disclosure{margin-top:24px;color:var(--np-inverse)}
.how-it-works{margin-top:24px}
.instruction{margin:10px 0 18px;font-weight:600}
.interest-form{max-width:440px}
.fine,.already{margin-top:14px}
.already a{color:var(--np-surface);font-weight:700;text-decoration:underline}
.interest-sent{padding:8px 0}
@media (max-width:820px){
  .hero{padding-top:32px}
  .hero-grid{grid-template-columns:1fr}
  .hero-mark{max-width:200px;margin:8px auto 0}
  .stats{grid-template-columns:1fr 1fr}
}
`;
