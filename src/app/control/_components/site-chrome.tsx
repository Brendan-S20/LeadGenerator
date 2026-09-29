import { DISCLOSURE_GBP } from "@/lib/render/html";
import { PRIVACY_PAGE_APPROVED, SAMPLES_GALLERY_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
// Static image import: a hashed, long-cacheable asset under `/_next/static/`
// with its intrinsic width and height, so the header reserves the box before
// the bytes arrive.
import logoLockup from "../../../../public/brand/customerready-logo.webp";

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

export function SiteFooter() {
  const c = COMPANY_CONTACT;
  const contact = c.entityLegalName && c.streetAddress && c.townStateZip && c.email ? c : null;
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
            {footerLinks().map((item) => (
              <li key={item.href}>
                <a href={item.href}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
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
export const SITE_CHROME_CSS = `
.np-wordmark{display:inline-flex;align-items:center}
.np-logo{height:30px;width:auto;max-width:52vw;display:block}
.np-nav-group{display:flex;align-items:center;gap:6px}
.np-nav ul,.np-menu ul{list-style:none;margin:0;padding:0}
.np-nav-wide ul{display:flex;gap:4px}
.np-nav a,.np-menu nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 12px;
  font-size:14px;font-weight:700;color:var(--np-ink);text-decoration:none;border-radius:4px}
.np-nav a:hover,.np-menu nav a:hover,.np-signin:hover{text-decoration:underline}
.np-signin{padding:0 12px}
.np-menu{display:none;position:relative}
.np-menu summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;min-height:44px;
  padding:0 14px;font-size:14px;font-weight:700;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.np-menu summary::-webkit-details-marker{display:none}
.np-menu[open] summary{background:var(--np-surface-alt)}
.np-menu nav{position:absolute;right:0;top:calc(100% + 6px);min-width:180px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:6px;
  box-shadow:0 18px 40px -20px rgba(18,32,25,.45)}
.np-menu nav a{display:flex;width:100%}
@media (max-width:640px){
  .np-logo{height:26px}
  .np-nav-wide{display:none}
  .np-menu{display:block}
}

.np-footer{text-align:left;padding:32px 0 40px}
.np-footer-row{max-width:1120px;margin:0 auto;padding:0 20px;display:grid;gap:14px}
.np-footer p{margin:0}
.np-footer-line{color:var(--np-surface);font-weight:700;font-size:14px}
.np-footer-contact span,.np-footer-contact a{display:inline-block;margin-right:10px}
.np-footer-links{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 18px}
.np-footer a{color:var(--np-surface);font-weight:700;text-decoration:underline;display:inline-flex;
  align-items:center;min-height:44px}
.np-footer-disclosure{max-width:70ch;line-height:1.55}
`;
