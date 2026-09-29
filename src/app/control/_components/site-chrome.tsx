import { DISCLOSURE_GBP } from "@/lib/render/html";
import { FOOTER_NOT_GOOGLE } from "./landing-copy";
import { PRIVACY_PAGE_APPROVED, SAMPLES_GALLERY_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
// Static image import: a hashed, long-cacheable asset under `/_next/static/`
// with its intrinsic width and height, so the header reserves the box before
// the bytes arrive.
// The lockup trimmed of the source file's empty canvas (the art filled 186 of
// its 660 pixels of height, so the header drew an 8px word), and sized for a
// 2x screen at the header's height.
import logoLockup from "../../../../public/brand/customerready-lockup.webp";

/**
 * The control host's header and footer, shared by the landing page, the sample
 * gallery and the legal pages. Server Components, no client JavaScript: the
 * phone menu is a native `<details>` element.
 *
 * Labels are growth's, `docs/copy-funnel-spec.md` 12.2 (header) and 12.12
 * (footer). A link to a surface that may not serve yet renders only when its
 * flag in `./launch-flags` is on, so nothing here points at a 404.
 *
 * Nav targets are `/#pricing` and `/#questions`, not bare fragments, so the
 * same header works from `/samples` and `/privacy`; on `/` the browser treats
 * them as same-page jumps. 12.2 points Samples at a `#samples` section on the
 * landing page; that section's copy (12.4) is pending compliance, so Samples
 * points at the gallery route until it exists.
 */

interface NavItem {
  readonly label: string;
  readonly href: string;
}

export function headerNavItems(flags = { samples: SAMPLES_GALLERY_APPROVED }): NavItem[] {
  return [
    ...(flags.samples ? [{ label: "Samples", href: "/samples" }] : []),
    { label: "Pricing", href: "/#pricing" },
    { label: "Questions", href: "/#questions" },
  ];
}

export function SiteHeader() {
  const items = headerNavItems();
  const links = items.map((item) => (
    <li key={item.href}>
      <a href={item.href}>{item.label}</a>
    </li>
  ));
  return (
    <header className="np-header">
      <div className="np-header-row">
        <a href="/" className="np-wordmark" aria-label="CustomerReady, home">
          <img
            src={logoLockup.src}
            alt="CustomerReady"
            width={logoLockup.width}
            height={logoLockup.height}
            className="np-logo"
          />
        </a>
        <div className="np-nav-group">
          {/* Two copies of the same three links, one per breakpoint. The one
              not in use is display:none, which also takes it out of the
              accessibility tree, so a screen reader meets one list. */}
          <nav className="np-nav np-nav-wide" aria-label="Main">
            <ul>{links}</ul>
          </nav>
          <details className="np-menu">
            <summary>Menu</summary>
            <nav aria-label="Main">
              <ul>{links}</ul>
            </nav>
          </details>
          <a href="/account" className="np-signin">
            Sign in
          </a>
        </div>
      </div>
    </header>
  );
}

/** The four facts, all set. The footer renders them only in this shape. */
export interface CompanyContact {
  readonly entityLegalName: string;
  readonly streetAddress: string;
  readonly townStateZip: string;
  readonly email: string;
}

/**
 * Brendan's facts for the footer (12.12) and the legal pages' contact block
 * (PV1, TM1). Null until he fills them in writing. "Nothing here ships with a
 * bracket in it": while any value is null the footer shows none of them.
 */
export const COMPANY_CONTACT: {
  readonly entityLegalName: string | null;
  readonly streetAddress: string | null;
  readonly townStateZip: string | null;
  readonly email: string | null;
} = {
  entityLegalName: null,
  streetAddress: null,
  townStateZip: null,
  email: null,
};

/**
 * The contact the footer renders, or null while any fact is unset. The email
 * is the inbox Brendan confirms in writing that he reads (PV1), so a non-null
 * value here is the "confirmed-read address" the landing's K3-Q8 waits on.
 */
export function footerContact(c: typeof COMPANY_CONTACT = COMPANY_CONTACT): CompanyContact | null {
  return c.entityLegalName && c.streetAddress && c.townStateZip && c.email
    ? { entityLegalName: c.entityLegalName, streetAddress: c.streetAddress, townStateZip: c.townStateZip, email: c.email }
    : null;
}

export function footerLinks(
  flags = { samples: SAMPLES_GALLERY_APPROVED, terms: TERMS_PAGE_APPROVED, privacy: PRIVACY_PAGE_APPROVED },
): NavItem[] {
  return [
    ...(flags.samples ? [{ label: "Sample sites", href: "/samples" }] : []),
    ...(flags.terms ? [{ label: "Terms", href: "/terms" }] : []),
    ...(flags.privacy ? [{ label: "Privacy", href: "/privacy" }] : []),
    { label: "Sign in", href: "/account" },
  ];
}

/**
 * `contact` and `flags` default to the module's own values; the landing page
 * passes the ones it already decided from, so one render reads one state.
 * K3-G1, `FOOTER_NOT_GOOGLE`, renders on every control page from 2026-09-29.
 */
export function SiteFooter({
  contact = footerContact(),
  flags,
}: {
  contact?: CompanyContact | null;
  flags?: { samples: boolean; terms: boolean; privacy: boolean };
} = {}) {
  return (
    <footer className="np-footer">
      <div className="np-footer-row">
        <p className="np-footer-line">CustomerReady, a product of The North.</p>
        {contact ? (
          <p className="np-footer-contact">
            <span>{contact.entityLegalName}</span> <span>{contact.streetAddress}</span>{" "}
            <span>{contact.townStateZip}</span> <a href={`mailto:${contact.email}`}>{contact.email}</a>
          </p>
        ) : null}
        <nav aria-label="Footer">
          <ul className="np-footer-links">
            {footerLinks(flags).map((item) => (
              <li key={item.href}>
                <a href={item.href}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <p className="np-footer-google">{FOOTER_NOT_GOOGLE}</p>
        <p className="np-footer-disclosure">{DISCLOSURE_GBP}</p>
      </div>
    </footer>
  );
}

/**
 * The chrome's own rules, injected once by each page that renders it. The
 * base `.np-header`, `.np-signin` and `.np-footer` rules live in
 * `./product-surface`; these extend them.
 */
/**
 * Comments out, whitespace collapsed. An inline stylesheet ships twice in an
 * App Router page (the HTML and the RSC payload), so every byte here is paid
 * for twice on the first load.
 */
export function minifyCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .replace(/\s*([{};])\s*/g, "$1")
    .replace(/;}/g, "}")
    .trim();
}

export const SITE_CHROME_CSS = minifyCss(`
/* The header stays on screen (sticky, set in ./product-surface) on a
   frosted surface, so a long page keeps its way home and its sign-in. Where
   backdrop-filter is missing the surface is opaque. */
.np-header{background:rgba(251,250,245,.94);border-bottom-color:rgba(220,226,216,.9);
  -webkit-backdrop-filter:saturate(1.6) blur(14px);backdrop-filter:saturate(1.6) blur(14px)}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.np-header{background:var(--np-surface)}}
.np-wordmark{display:inline-flex;align-items:center}
.np-logo{height:28px;width:auto;max-width:52vw;display:block}
.np-nav-group{display:flex;align-items:center;gap:6px}
.np-nav ul,.np-menu ul{list-style:none;margin:0;padding:0}
.np-nav-wide ul{display:flex;gap:2px}
.np-nav a,.np-menu nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;
  font-size:14.5px;font-weight:700;color:var(--np-ink);text-decoration:none;border-radius:10px}
.np-nav a:hover,.np-menu nav a:hover{background:rgba(18,104,76,.08);color:var(--np-accent)}
/* Sign in is a link like the others, not a button: 12.2 puts no button in
   the header. A hairline divider sets it apart from the page links. */
.np-signin{position:relative;padding:0 14px;margin-left:10px;border-radius:10px;font-size:14.5px}
.np-signin::before{content:"";position:absolute;left:-8px;top:13px;bottom:13px;width:1px;background:var(--np-line)}
.np-signin:hover{background:rgba(18,104,76,.08);color:var(--np-accent);text-decoration:none}
.np-menu{display:none;position:relative}
.np-menu summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;min-height:44px;
  padding:0 14px;font-size:14px;font-weight:700;border:1px solid var(--np-line);border-radius:10px}
.np-menu summary::-webkit-details-marker{display:none}
.np-menu[open] summary{background:var(--np-surface-alt)}
.np-menu nav{position:absolute;right:0;top:calc(100% + 8px);min-width:200px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:14px;padding:6px;
  box-shadow:0 24px 48px -24px rgba(18,32,25,.5)}
.np-menu nav a{display:flex;width:100%}
@media (max-width:640px){
  .np-logo{height:22px}
  .np-nav-wide{display:none}
  .np-menu{display:block}
  .np-signin{margin-left:2px;padding:0 10px}
  .np-signin::before{display:none}
}

/* The footer: the name and the links on one row at desktop, the two
   Google lines under a rule, full width. */
.np-footer{text-align:left;padding:56px 0 48px;border-top:1px solid rgba(207,224,214,.16);font-size:13.5px}
.np-footer-row{max-width:1120px;margin:0 auto;padding:0 20px;display:grid;gap:14px 48px;
  grid-template-columns:minmax(0,1fr) auto;
  grid-template-areas:"line nav" "contact nav" "google google" "disclosure disclosure"}
.np-footer p{margin:0}
.np-footer-line{grid-area:line;color:var(--np-surface);font-weight:800;font-size:16px;letter-spacing:-.005em}
.np-footer-contact{grid-area:contact;line-height:1.7}
.np-footer-row>nav{grid-area:nav;align-self:start}
.np-footer-contact span,.np-footer-contact a{display:inline-block;margin-right:10px}
.np-footer-links{list-style:none;margin:-12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:0 24px}
.np-footer a{color:var(--np-surface);font-weight:700;text-decoration:underline;text-underline-offset:3px;display:inline-flex;
  align-items:center;min-height:44px}
.np-footer-google{grid-area:google;margin-top:18px!important;padding-top:24px;border-top:1px solid rgba(207,224,214,.16);
  color:var(--np-surface);font-size:13.5px}
.np-footer-disclosure{grid-area:disclosure;max-width:78ch;line-height:1.6}
@media (max-width:640px){
  .np-footer{padding:40px 0 36px}
  .np-footer-row{grid-template-columns:1fr;grid-template-areas:"line" "contact" "nav" "google" "disclosure"}
  .np-footer-links{margin:0}
}
`);
