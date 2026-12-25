import {
  FOOTER_DBA_LINE,
  FOOTER_ENTITY_LINE,
  FOOTER_NOT_GOOGLE,
  FOOTER_SERVICE_LINE,
  OPERATOR_ADDRESS_LINE_1,
  OPERATOR_ADDRESS_LINE_2,
  OPERATOR_EMAIL,
  OPERATOR_NAME,
  OPERATOR_PHONE,
  OPERATOR_PHONE_HREF,
} from "./landing-copy";
import {
  ASSUMED_NAME_FILING_RECORDED,
  contactInbox,
  PRIVACY_PAGE_APPROVED,
  SAMPLES_GALLERY_APPROVED,
  TERMS_PAGE_APPROVED,
} from "./launch-flags";
// Static image import: a hashed, long-cacheable asset under `/_next/static/`
// with its intrinsic width and height, so the header reserves the box before
// the bytes arrive.
// The lockup trimmed of the source file's empty canvas (the art filled 186 of
// its 660 pixels of height, so the header drew an 8px word), and sized for a
// 2x screen at the header's height.
import logoLockup from "../../../../public/brand/customerready-lockup.webp";
import { PhoneMenu } from "./phone-menu";

/**
 * The control host's header and footer, shared by the landing page, the sample
 * gallery and the legal pages. Server Components; the phone menu is a native
 * `<details>` element, and its one Client Component (`./phone-menu`) only
 * closes it when a link in it is tapped (issue #380).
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

/**
 * The id the skip link jumps to. A page that passes `skipTo={MAIN_ID}` to
 * `SiteHeader` puts the same id on its `<main>` (issue #422).
 */
export const MAIN_ID = "main";

/** `origin` goes before every link, for a page served on another host (the directory, issue #125). Omitted, links stay relative. */
export function SiteHeader({ skipTo, origin = "" }: { readonly skipTo?: string; readonly origin?: string } = {}) {
  const items = headerNavItems();
  const links = items.map((item) => (
    <li key={item.href}>
      <a href={`${origin}${item.href}`}>{item.label}</a>
    </li>
  ));
  return (
    <header className="np-header">
      {skipTo ? (
        <a href={`#${skipTo}`} className="np-skip">
          Skip to content
        </a>
      ) : null}
      <div className="np-header-row">
        <a href={`${origin}/`} className="np-wordmark" aria-label="CustomerReady, home">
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
          <PhoneMenu>
            <nav aria-label="Main">
              <ul>{links}</ul>
            </nav>
          </PhoneMenu>
          <a href={`${origin}/account`} className="np-signin">
            Sign in
          </a>
        </div>
      </div>
    </header>
  );
}

/**
 * The footer's legal-name lines, docs/03 "Ruling 2026-09-30 (sprint kk10)",
 * 12.12: "exactly one line on the footer carries the suffix, and it is always
 * present." While no assumed-name filing is recorded that line is KK10-E1.
 * Once it is, growth's brand line leads and KK10-E2 carries the suffix; the
 * brand line never renders without E2 beside it.
 */
export function footerEntityLines(dbaFiled: boolean = ASSUMED_NAME_FILING_RECORDED): readonly string[] {
  return dbaFiled ? [FOOTER_SERVICE_LINE, FOOTER_DBA_LINE] : [FOOTER_ENTITY_LINE];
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
 * `inbox`, `dbaFiled` and `flags` default to the module's own values; the
 * landing page passes the ones it already decided from, so one render reads
 * one state. K3-G1, `FOOTER_NOT_GOOGLE`, renders on every control page from
 * 2026-09-29. Brendan's company contact renders directly; `CONTACT_INBOX_LIVE`
 * stays reserved for the separate CustomerReady inbox.
 */
export function SiteFooter({
  inbox = contactInbox(),
  dbaFiled = ASSUMED_NAME_FILING_RECORDED,
  flags,
  origin = "",
}: {
  inbox?: string | null;
  dbaFiled?: boolean;
  flags?: { samples: boolean; terms: boolean; privacy: boolean };
  origin?: string;
} = {}) {
  const [first, ...rest] = footerEntityLines(dbaFiled);
  return (
    <footer className="np-footer">
      <div className="np-footer-row">
        <p className="np-footer-line">{first}</p>
        <div className="np-footer-contact">
          {rest.map((line) => (
            <p key={line} className="np-footer-entity">
              {line}
            </p>
          ))}
          <p className="np-footer-entity">{OPERATOR_NAME}</p>
          <p className="np-footer-entity">{OPERATOR_ADDRESS_LINE_1}</p>
          <p className="np-footer-entity">{OPERATOR_ADDRESS_LINE_2}</p>
          <p className="np-footer-entity">
            <a href={OPERATOR_PHONE_HREF}>{OPERATOR_PHONE}</a>
          </p>
          <p className="np-footer-entity">
            <a href={`mailto:${OPERATOR_EMAIL}`}>{OPERATOR_EMAIL}</a>
          </p>
          {/* #318: the inbox line renders only when it adds a different address. */}
          {inbox && inbox !== OPERATOR_EMAIL ? (
            <p className="np-footer-inbox">
              <a href={`mailto:${inbox}`}>{inbox}</a>
            </p>
          ) : null}
        </div>
        <nav aria-label="Footer">
          <ul className="np-footer-links">
            {footerLinks(flags).map((item) => (
              <li key={item.href}>
                <a href={`${origin}${item.href}`}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <p className="np-footer-google">{FOOTER_NOT_GOOGLE}</p>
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
/* Every value here is a token from ./product-surface (docs/design/landing-system.md);
   the rows sit in the one 1200 container, so the logo does not move between
   the landing, /samples and the legal pages. */
/* The header stays on screen (sticky, set in ./product-surface) on a
   frosted surface, so a long page keeps its way home and its sign-in. Where
   backdrop-filter is missing the surface is opaque. */
.np-header{background:var(--np-surface-frost);
  -webkit-backdrop-filter:saturate(1.6) blur(14px);backdrop-filter:saturate(1.6) blur(14px)}
@supports not ((backdrop-filter:blur(1px)) or (-webkit-backdrop-filter:blur(1px))){.np-header{background:var(--np-surface)}}
/* Off screen until a keyboard user tabs to it, then shown over the header
   (issue #422). Scoped under .np-header so ".np a{color:inherit}" does not
   paint its text the colour of its own background. */
.np-header .np-skip{position:absolute;left:-9999px;top:8px;z-index:6;padding:12px 16px;border-radius:var(--np-radius-s);
  background:var(--np-ink);color:var(--np-surface);font-weight:700;text-decoration:none}
.np-header .np-skip:focus{left:12px}
/* Scroll padding, not scroll margin: the browser then also treats a focused
   field or link that sits under the header as out of view and brings it
   clear (Shift+Tab up a long form, #N). It covers in-page jumps too. */
:root{scroll-padding-top:80px}
.np-wordmark{display:inline-flex;align-items:center}
.np-logo{height:26px;width:auto;max-width:52vw;display:block;object-fit:contain;object-position:left center}
/* ".np img{max-width:100%}" outranks the 52vw cap, so on a phone under 390px
   the logo's box narrows to the room beside Menu and Sign in while its height
   stays fixed. contain scales the art inside that box instead of squeezing it
   (issue #595: 120x22 at 320px, a 37% squeeze). The box, and the header, keep
   their size. */
/* Windows high contrast: forced colours repaint the header black but leave
   images alone, and the lockup is dark ink on transparent, so on a dark
   contrast theme "CR" and "CUSTOMER" all but vanish (issue #449). A light
   plate behind the image keeps it readable. The outline widens the plate
   without padding, so the logo keeps its size. Nothing changes otherwise. */
@media (forced-colors:active){.np-logo{forced-color-adjust:none;background:#fff;outline:4px solid #fff;border-radius:4px}}
.np-nav-group{display:flex;align-items:center;gap:4px}
.np-nav ul,.np-menu ul{list-style:none;margin:0;padding:0}
.np-nav-wide ul{display:flex;gap:4px}
.np-nav a,.np-menu nav a{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;white-space:nowrap;
  font-size:15px;font-weight:700;color:var(--np-ink);text-decoration:none;border-radius:var(--np-radius-s)}
.np-nav a:hover,.np-menu nav a:hover{background:var(--np-accent-tint)}
/* Sign in is a link like the others, not a button: 12.2 puts no button in
   the header. */
.np-signin{padding:0 14px}
.np-signin:hover{background:var(--np-accent-tint);text-decoration:none}
.np-menu{display:none;position:relative}
.np-menu summary{list-style:none;cursor:pointer;display:inline-flex;align-items:center;min-height:44px;
  padding:0 14px;font-size:15px;font-weight:700;border:1.5px solid var(--np-edge);border-radius:var(--np-radius-s)}
.np-menu summary::-webkit-details-marker{display:none}
.np-menu[open] summary{background:var(--np-accent-tint)}
.np-menu nav{position:absolute;right:0;top:calc(100% + 8px);min-width:200px;background:var(--np-surface);
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:6px;box-shadow:var(--np-shadow-lift)}
.np-menu nav a{display:flex;width:100%}
@media (max-width:640px){
  .np-logo{height:22px}
  .np-nav-wide{display:none}
  .np-menu{display:block}
  .np-signin{padding:0 10px}
}

/* The footer: the name and the links on one row at desktop, K3-G1 under a
   rule. No DISCLOSURE_GBP here: it renders wherever a price is stated (the
   hero, the proof strip, under the ladder), and the footer states none
   (docs/03 ruling ll1). */
.np-footer{text-align:left;padding:var(--np-band-s) 0;font-size:var(--np-small)}
.np-footer-row{max-width:var(--np-wrap);margin:0 auto;padding:0 var(--np-gutter);display:grid;gap:12px 48px;
  grid-template-columns:minmax(0,1fr) auto;
  grid-template-areas:"line nav" "contact nav" "google google"}
.np-footer p{margin:0}
.np-footer-line{grid-area:line;color:var(--np-surface);font-weight:700;font-size:16px}
.np-footer-contact{grid-area:contact;display:grid;gap:2px;line-height:1.7}
.np-footer-row>nav{grid-area:nav;align-self:start}
.np-footer-entity{color:var(--np-surface)}
.np-footer-links{list-style:none;margin:-12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:0 24px}
.np-footer a{color:var(--np-surface);font-weight:700;text-decoration:underline;text-underline-offset:3px;display:inline-flex;
  align-items:center;min-height:44px}
.np-footer-google{grid-area:google;margin-top:16px!important;padding-top:24px;border-top:1px solid var(--np-ink-line);color:var(--np-surface)}
@media (max-width:640px){
  .np-footer-row{grid-template-columns:1fr;grid-template-areas:"line" "contact" "nav" "google"}
  .np-footer-links{margin:0}
}
`);
