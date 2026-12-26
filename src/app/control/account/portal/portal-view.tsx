import type { ReactNode } from "react";
import { contactInbox, PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "@/app/control/_components/launch-flags";
import { CANCEL_BUTTON_FINE_PRINT, CANCEL_BUTTON_FINE_PRINT_PAUSED } from "@/app/_lib/accounts/copy";
import {
  CANCEL_GO,
  CANCEL_HEADING,
  CANCEL_NO_PLAN,
  CANCEL_WHERE,
  CHANGES_QUESTION,
  CONTACT_HEADING,
  CONTACT_UNAVAILABLE,
  contactLine,
  changesLeftLine,
  DOMAIN_QUESTION,
  EXPORT_BUTTON,
  EXPORT_EMAIL_SUBJECT,
  EXPORT_HEADING,
  EXPORT_HOW,
  HELP_HEADING,
  LEGAL_HEADING,
  LINKS_HEADING,
  mailto,
  NEXT_STEP,
  NO_CHANGES_PLAN,
  OPEN_SITE,
  OVERVIEW_HEADING,
  PHOTOS_ASK,
  PHOTOS_EMAIL_SUBJECT,
  PHOTOS_HEADING,
  PHOTOS_HOW,
  PHOTOS_NO_PLAN,
  PLAN_QUESTION,
  PORTAL_NAV_LABEL,
  PRIVACY_LINK,
  REQUESTS_QUESTION,
  SIGN_OUT,
  SKIP_TO_CONTENT,
  SIGNED_IN_AS,
  SITE_QUESTION,
  TERMS_LINK,
  WAITING_QUESTION,
} from "./copy";
import { NO_OPEN_REQUESTS, NOTHING_WAITING, type PortalOverview } from "./overview";
import { PORTAL_TABS, tabHref, type PortalTab } from "./tabs";

type FormAction = (formData: FormData) => void | Promise<void>;

/**
 * The subscriber portal's frame (issue #172): the product lockup, the
 * business's name, who is signed in, sign out, and the six tabs, in the
 * public site's palette (`.np`, cream, forest green, charcoal). Server
 * markup only: each tab is a plain link, so there is no client script.
 */
export const LOGO_SRC = "/brand/customerready-lockup.webp";

/** Where the skip link lands: the open tab's body, past the header and the tab list (issue #428). */
export const PORTAL_CONTENT_ID = "portal-content";

export function PortalShell({
  businessName,
  email,
  active,
  signOutAction,
  logoSrc = LOGO_SRC,
  children,
}: {
  businessName: string;
  email: string;
  active: PortalTab;
  signOutAction?: FormAction;
  logoSrc?: string;
  children: ReactNode;
}) {
  return (
    <main className="account portal np-container-narrow">
      <style>{PORTAL_CSS}</style>
      <header className="portal-top">
        <a href={`#${PORTAL_CONTENT_ID}`} className="portal-skip">
          {SKIP_TO_CONTENT}
        </a>
        <div className="portal-top-row">
          <a href="/" className="portal-brand" aria-label="CustomerReady, home">
            <img src={logoSrc} alt="CustomerReady" width={640} height={74} />
          </a>
          {signOutAction ? (
            <form action={signOutAction} className="portal-signout">
              <button type="submit">{SIGN_OUT}</button>
            </form>
          ) : null}
        </div>
        <h1 className="np-h1 portal-name">{businessName}</h1>
        <p className="np-small portal-who">{SIGNED_IN_AS(email)}</p>
        <nav aria-label={PORTAL_NAV_LABEL}>
          <ul className="portal-nav">
            {PORTAL_TABS.map((t) => (
              <li key={t.id}>
                <a href={tabHref(t.id)} aria-current={t.id === active ? "page" : undefined} data-tab={t.id}>
                  {t.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </header>
      <div className="portal-page" id={PORTAL_CONTENT_ID}>
        {children}
      </div>
    </main>
  );
}

export function TabHeading({ children, id }: { children: ReactNode; id?: string }) {
  return (
    <h2 className="np-h2 portal-tab-h" id={id}>
      {children}
    </h2>
  );
}

export function OverviewSection({ overview, nextStep }: { overview: PortalOverview; nextStep: { label: string; href: string | null } }) {
  return (
    <section className="portal-overview" aria-labelledby="overview-h">
      <TabHeading id="overview-h">{OVERVIEW_HEADING}</TabHeading>

      <div className="np-card portal-card" data-q="site">
        <p className="portal-q">{SITE_QUESTION}</p>
        <p className={`portal-site portal-site-${overview.site.status}`} data-site={overview.site.status}>
          <span className="portal-dot" aria-hidden="true" />
          {overview.site.label}
        </p>
        <p className="np-body portal-note">{overview.site.note}</p>
        {overview.site.href ? (
          <a className="np-btn np-btn-ghost portal-btn" href={overview.site.href}>
            {OPEN_SITE}
          </a>
        ) : null}
      </div>

      <div className="np-card portal-card" data-q="waiting">
        <p className="portal-q">{WAITING_QUESTION}</p>
        {overview.waiting.length === 0 ? (
          <p className="np-body portal-none">{overview.waitingNote ?? NOTHING_WAITING}</p>
        ) : (
          <ul className="portal-list">
            {overview.waiting.map((w) => (
              <li key={w.key} data-waiting={w.key}>
                <a href={w.href}>{w.label}</a>
              </li>
            ))}
          </ul>
        )}
        {/* The next step only when nothing above already names it. */}
        {nextStep.href && overview.waiting.length === 0 ? (
          <div className="portal-next">
            <p className="portal-next-label">{NEXT_STEP}</p>
            <a className="np-btn np-btn-primary portal-btn" href={nextStep.href}>
              {nextStep.label}
            </a>
          </div>
        ) : null}
      </div>

      <div className="np-card portal-card" data-q="requests">
        <p className="portal-q">{REQUESTS_QUESTION}</p>
        {overview.openRequests === null ? (
          <p className="np-body portal-none">{NO_CHANGES_PLAN}</p>
        ) : overview.openRequests.length === 0 ? (
          <p className="np-body portal-none">{NO_OPEN_REQUESTS}</p>
        ) : (
          <ul className="portal-list portal-requests">
            {overview.openRequests.map((r, i) => (
              <li key={`${i}-${r.summary}`}>
                <span className="portal-req-summary">{r.summary}</span>
                <span className="np-small portal-req-meta">
                  {r.status}
                  {r.due ? `, ${r.due.charAt(0).toLowerCase()}${r.due.slice(1)}` : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <dl className="np-card portal-card portal-facts">
        <div data-q="changes">
          <dt>{CHANGES_QUESTION}</dt>
          <dd>{overview.changes ? changesLeftLine(overview.changes.left, overview.changes.limit, overview.changes.period) : NO_CHANGES_PLAN}</dd>
        </div>
        <div data-q="plan">
          <dt>{PLAN_QUESTION}</dt>
          <dd>
            {overview.plan}
            {overview.planDetail ? <span className="np-small portal-detail">{overview.planDetail}</span> : null}
          </dd>
        </div>
        <div data-q="domain">
          <dt>{DOMAIN_QUESTION}</dt>
          <dd>{overview.domain}</dd>
        </div>
      </dl>

      <nav className="portal-links" aria-label={LINKS_HEADING} data-q="links">
        <p className="portal-q">{LINKS_HEADING}</p>
        <ul>
          {overview.links.map((l) => (
            <li key={l.key}>
              <a className="np-btn np-btn-ghost portal-btn" href={l.href} data-link={l.key}>
                {l.label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
    </section>
  );
}

/**
 * My site's first card: the status label, its note and the link to the site.
 * Issue #251: the status note, never the held line, which My site's offline
 * box already says once.
 */
export function SiteCard({ overview }: { overview: PortalOverview }) {
  return (
    <div className="np-card portal-card" data-q="site">
      <p className={`portal-site portal-site-${overview.site.status}`} data-site={overview.site.status}>
        <span className="portal-dot" aria-hidden="true" />
        {overview.site.label}
      </p>
      <p className="np-body portal-note">{overview.site.statusNote}</p>
      {overview.site.href ? (
        <a className="np-btn np-btn-ghost portal-btn" href={overview.site.href}>
          {OPEN_SITE}
        </a>
      ) : null}
    </div>
  );
}

export function PhotosSection({ claimed, inbox = contactInbox(), gallery }: { claimed: boolean; inbox?: string | null; gallery?: ReactNode }) {
  return (
    <section className="portal-photos" aria-labelledby="photos-h">
      <TabHeading id="photos-h">{PHOTOS_HEADING}</TabHeading>
      {/* Issue #66 and PR #234: Growth and Command build their before and after gallery here, behind its own gates. */}
      {gallery ?? null}
      <div className="np-card portal-card portal-card-mail">
        {claimed ? (
          <>
            <p className="np-body">{PHOTOS_HOW}</p>
            {inbox ? (
              <>
                <p className="np-body">{PHOTOS_ASK}</p>
                <a className="np-btn np-btn-ghost portal-btn portal-btn-mail" href={mailto(inbox, PHOTOS_EMAIL_SUBJECT)}>
                  {inbox}
                </a>
              </>
            ) : (
              <p className="np-body">{CONTACT_UNAVAILABLE}</p>
            )}
          </>
        ) : (
          <p className="np-body">{PHOTOS_NO_PLAN}</p>
        )}
      </div>
    </section>
  );
}

export function HelpSection({
  exportProfile,
  exportSite,
  canCancel,
  cancelScheduledLine = null,
  canceledBillLine = null,
  cancelLine,
  paused = false,
  extra,
  inbox = contactInbox(),
  legal = { terms: TERMS_PAGE_APPROVED, privacy: PRIVACY_PAGE_APPROVED },
}: {
  /** `exportProfileSentence(...)`: only with manager access, else null. */
  exportProfile: string | null;
  /**
   * `exportSiteSentence(...)`, the approved ownership sentence for this
   * tenant, only for an owner who pays or has paid (`exportOffered`). Null,
   * no export card: an unpaid claimed owner is not told the site is theirs
   * (Product GATE on PR #247; widening it is Brendan's legal call).
   */
  exportSite: string | null;
  /** An active or past-due plan with no cancel scheduled: the cancel button is on Plan & domain. */
  canCancel: boolean;
  /** The approved scheduled-cancel line, when a cancel is already scheduled: the plan runs to the period end. */
  cancelScheduledLine?: string | null;
  /** The bill still to be charged after that cancel, as on Plan & domain. */
  canceledBillLine?: string | null;
  /** The line under the cancel button on Plan & domain, repeated here. Omitted, the line for no unpaid bill. */
  cancelLine?: string;
  /** Issue #251: the plan reads paused, or ops holds the public site offline, so the cancel line is the paused one, as on Plan & domain. */
  paused?: boolean;
  /** Sections behind their own flags (the named contact and quarterly call). */
  extra?: ReactNode;
  inbox?: string | null;
  legal?: { terms: boolean; privacy: boolean };
}) {
  return (
    <section className="portal-help" aria-labelledby="help-h">
      <TabHeading id="help-h">{HELP_HEADING}</TabHeading>

      <div className="np-card portal-card portal-card-mail" id="contact">
        <h3 className="np-h3">{CONTACT_HEADING}</h3>
        {inbox ? (
          <>
            <p className="np-body">{contactLine(inbox)}</p>
            <a className="np-btn np-btn-ghost portal-btn portal-btn-mail" href={`mailto:${inbox}`}>
              {inbox}
            </a>
          </>
        ) : (
          <p className="np-body">{CONTACT_UNAVAILABLE}</p>
        )}
      </div>

      {extra ?? null}

      {exportSite !== null ? (
      <div className="np-card portal-card" id="export">
        <h3 className="np-h3">{EXPORT_HEADING}</h3>
        {/* INV-26: profile first where both appear, never the profile line alone, separate paragraphs. */}
        {exportProfile ? <p className="np-disclosure">{exportProfile}</p> : null}
        <p className="np-disclosure">{exportSite}</p>
        {inbox ? (
          <>
            <p className="np-body">{EXPORT_HOW}</p>
            <a className="np-btn np-btn-ghost portal-btn" href={mailto(inbox, EXPORT_EMAIL_SUBJECT)} data-link="export-mail">
              {EXPORT_BUTTON}
            </a>
          </>
        ) : (
          <p className="np-body">{CONTACT_UNAVAILABLE}</p>
        )}
      </div>
      ) : null}

      <div className="np-card portal-card" id="cancel-help">
        <h3 className="np-h3">{CANCEL_HEADING}</h3>
        {canCancel ? (
          <>
            <p className="np-body">{CANCEL_WHERE}</p>
            <p className="np-small">{cancelLine ?? (paused ? CANCEL_BUTTON_FINE_PRINT_PAUSED : CANCEL_BUTTON_FINE_PRINT)}</p>
            <a className="np-btn np-btn-ghost portal-btn" href={tabHref("plan", "cancel")}>
              {CANCEL_GO}
            </a>
          </>
        ) : cancelScheduledLine ? (
          <>
            <p className="np-body">{cancelScheduledLine}</p>
            {canceledBillLine ? <p className="np-body">{canceledBillLine}</p> : null}
          </>
        ) : (
          <p className="np-body">{CANCEL_NO_PLAN}</p>
        )}
      </div>

      {legal.terms || legal.privacy ? (
        <div className="np-card portal-card">
          <h3 className="np-h3">{LEGAL_HEADING}</h3>
          <ul className="portal-list">
            {legal.terms ? (
              <li>
                <a href="/terms">{TERMS_LINK}</a>
              </li>
            ) : null}
            {legal.privacy ? (
              <li>
                <a href="/privacy">{PRIVACY_LINK}</a>
              </li>
            ) : null}
          </ul>
        </div>
      ) : null}
    </section>
  );
}

// Comments about the rules below live here, outside the string: the string is sent to the browser as page HTML.
// Off screen until a keyboard user tabs to it (issue #428), like the marketing header's (#422).
// Plan & domain: the plan switch, the domain card and cancel each get room of their own.
// The support address is one unbreakable word. The card's grid column used to grow to the button's width, and past the
// card's edge at 320px (`.portal-card-mail` below stops the column at the card). Below 350px the button trades a little
// padding and a pixel of type for the whole address on one line.
export const PORTAL_CSS = `
.portal{padding:20px 20px 96px}
.portal-top{border-bottom:1px solid var(--np-line);padding:0 0 12px;margin:0 0 20px}
.portal-top .portal-skip{position:absolute;left:-9999px;top:8px;z-index:6;padding:12px 16px;border-radius:var(--np-radius-s);
  background:var(--np-ink);color:var(--np-surface);font-weight:700;text-decoration:none}
.portal-top .portal-skip:focus{left:12px}
.portal-top-row{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:48px}
.portal-brand{display:inline-flex;align-items:center;text-decoration:none;color:inherit}
.portal-brand img{height:24px;width:auto;display:block}
.portal-signout{margin:0}
.portal-signout button{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;white-space:nowrap;border:1px solid var(--np-edge);
  border-radius:var(--np-radius-pill);background:var(--np-surface);color:var(--np-ink);font:inherit;font-size:14px;font-weight:700;cursor:pointer}
.portal-signout button:hover{background:var(--np-accent-tint)}
.portal-name{margin:16px 0 4px;overflow-wrap:anywhere}
.portal-who{margin:0;color:var(--np-ink-muted);overflow-wrap:anywhere}
.portal-nav{display:flex;flex-wrap:wrap;gap:6px;margin:14px 0 0;padding:0;list-style:none}
.portal-nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border-radius:var(--np-radius-pill);
  border:1px solid var(--np-line);text-decoration:none;font-size:14px;font-weight:700;color:var(--np-ink);background:var(--np-surface)}
.portal-nav a:hover{background:var(--np-accent-tint)}
.portal-nav a[aria-current="page"]{background:var(--np-accent);border-color:var(--np-accent);color:var(--np-accent-ink)}
.portal-tab-h{margin:0 0 14px}
.portal-card{margin:0 0 16px;display:grid;gap:10px;justify-items:start}
.portal-card>*{margin:0}
.portal-card .np-h3{margin:0}
.portal-q{margin:0;font-size:var(--np-micro);font-weight:700;letter-spacing:.12em;text-transform:uppercase;color:var(--np-accent)}
.portal-site{margin:0;display:flex;align-items:center;gap:10px;font-size:var(--np-h3);font-weight:800;line-height:1.3}
.portal-dot{width:10px;height:10px;flex:0 0 auto;border-radius:999px;background:var(--np-ink-muted)}
.portal-site-paid_live .portal-dot,.portal-site-live_unreviewed .portal-dot,.portal-site-test_live .portal-dot,.portal-site-test_live_unreviewed .portal-dot{background:var(--np-accent)}
.portal-site-live_past_due .portal-dot{background:var(--np-danger)}
.portal-site-awaiting_review .portal-dot{background:var(--np-accent);box-shadow:0 0 0 3px var(--np-accent-tint)}
.portal-site-offline .portal-dot{background:var(--np-danger)}
.portal-note,.portal-none{margin:0}
.portal-btn{display:inline-flex;align-items:center;justify-content:center;min-height:44px;max-width:100%;text-decoration:none;text-align:center}
.portal-card-mail{grid-template-columns:minmax(0,1fr)}
.portal-btn-mail{overflow-wrap:anywhere}
@media (max-width:349px){.portal-btn-mail{padding:0 8px;font-size:15px}}
.portal-list{list-style:none;margin:0;padding:0;width:100%;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow:hidden}
.portal-list li{padding:12px 14px;border-bottom:1px solid var(--np-line);display:grid;gap:2px}
.portal-list li:last-child{border-bottom:none}
.portal-list a{font-weight:800;min-height:24px;overflow-wrap:anywhere}
.portal-req-summary{font-weight:800;overflow-wrap:anywhere}
.portal-req-meta{color:var(--np-ink-muted)}
.portal-next{display:grid;gap:8px;width:100%}
.portal-next-label{margin:0;font-size:14px;font-weight:800}
.portal-facts{display:grid;gap:0;padding-top:4px;padding-bottom:4px}
.portal-facts div{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,3fr);gap:12px;padding:12px 0;border-bottom:1px solid var(--np-line);width:100%}
.portal-facts div:last-child{border-bottom:none}
.portal-facts dt{margin:0;font-size:14px;color:var(--np-ink-muted)}
.portal-facts dd{margin:0;font-weight:700;overflow-wrap:anywhere;min-width:0}
.portal-detail{display:block;margin-top:4px;font-weight:400}
.portal-links{margin:8px 0 0}
.portal-links .portal-q{margin:0 0 10px}
.portal-links ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:10px}
.portal-page>section{margin:0 0 8px}
.portal-page .status,.portal-page .publish,.portal-page .facts,.portal-page .change-requests{margin-top:0}
.portal-page .plan-switch{margin:28px 0 0;padding-top:4px}
.portal-page .plan-switch h2{margin:0 0 8px}
.portal-page .plan-switch ul{margin-top:14px;gap:12px}
.portal-page .plan-switch .np-btn{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:10px 18px;line-height:1.3;text-align:center;text-decoration:none}
@media (max-width:640px){.portal-page .plan-switch .np-btn{display:flex;width:100%}}
.portal-page .domain{margin:28px 0 0}
.portal-page .cancel{margin-top:32px;padding-top:20px;border-top:1px solid var(--np-line)}
.portal-page .receipts{margin-top:28px}
@media (max-width:640px){
  .portal-links ul{display:grid;grid-template-columns:1fr 1fr}
  .portal-links .portal-btn{width:100%}
  .portal-next .portal-btn{width:100%}
  .portal-facts div{grid-template-columns:1fr;gap:4px}
}
@media (max-width:420px){.portal-brand img{height:20px}.portal-nav a{padding:0 12px;font-size:13px}}
`;
