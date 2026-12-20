import { townOfPath, townPagePath, townPhotoIdFor, townReviewFor } from "@/lib/seo/town-evidence";
import { distinctPlaces } from "@/lib/geo/us-states";
import type {
  Action,
  BusinessFacts,
  ClaimsContract,
  ProofFeed,
  Section,
  SitePage,
  SitePlan,
  TrustSignal,
} from "@/lib/schemas/site";
import { establishedCell, establishedMark, templatePlacements } from "@/lib/industry/fact-templates";
import { localBusinessJsonLd } from "@/lib/pipeline/dress";
import { luminance } from "@/lib/pipeline/qa";
import { DENSITY, TYPE, fluid } from "@/lib/design/tokens";
import { theme as getTheme, type Theme } from "@/lib/design/themes";
import { depthCss, monogram } from "@/lib/design/signature";
import {
  presentationColor,
  resolvePresentation,
  type Presentation,
  type PresentationRecord,
} from "@/lib/design/variation";
import { ctaFor, HOME_PAIR_PLACE_PACKS, leadFormFor, pack } from "@/lib/industry/packs";
import { leadFormGoesHere, type LeadForm } from "@/lib/schemas/lead";
import { leadFormCss, leadFormHtml } from "./lead-form";
import { breadcrumbJsonLd } from "@/lib/seo";
import { slotsFor } from "@/lib/photos/slots";
import type { StockImage } from "@/lib/photos/stock";
import { resolveStockBand, type ResolvedStockBand } from "@/lib/design/stock-positions";
import { drawableOwnerPair, OWNER_POSITIONS, OwnerPhotoPage } from "@/lib/design/owner-positions";
import { fallbackFaceCss, fontFaceCss, fontPreload, priceWeight } from "@/lib/design/fonts/faces";
import { FAVICON_SERVED, faviconLink } from "@/lib/design/favicon";
import { SHARE_CARD_PATH, SHARE_CARD_SIZE, shareCard, type ShareCard } from "./share-card";
import { iconFor, iconSvg, tradeMark } from "@/lib/design/icons";
import { grainFor, grainSvg } from "@/lib/design/grain";
import { ownerVariantWidthsIn, type OwnerPhotoMap, type OwnerPhotoRender, type OwnerVariantSet } from "@/lib/photos/owner";
import { GBP_REVIEW_SOURCE } from "./review-source";
import { directionCss, directionOf, OFFER_SLOT_HTML, type Direction } from "./directions";

/**
 * The renderer. One component catalog, four themes, six industry packs.
 * docs/05-design-system.md and docs/06-conversion-standard.md.
 *
 * Section markup is identical across themes. What changes is the theme's
 * variant flags. What changes across packs is which sections exist and in what
 * order, because the ordering is driven by what the buyer is afraid of.
 *
 * Three things are load bearing and easy to break:
 *   1. The phone number appears in the header, in the hero, and in a bar fixed
 *      to the bottom on mobile. Mobile is 73 to 88 percent of traffic for these
 *      categories and it converts worse everywhere except legal, where the
 *      conversion action is a tap to call. That gap is an unoptimized mobile
 *      experience, not a law of nature.
 *   2. Reviews render town and job type. In a small town that turns a stranger's
 *      review into a neighbor's, and no national template does it.
 *   3. There is no JavaScript. Every 0.1 seconds of mobile load time was worth
 *      21.6 percent more lead form progression in the Google and Deloitte study,
 *      which makes a chat widget on first paint measurably more expensive than
 *      the chat widget is worth.
 */

export interface RenderInput {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  activePath: string;
  siteUrl: string;
  proof?: ProofFeed;
  previewBanner?: boolean;
  /**
   * The tenant's resolved presentation: one option id per variation axis,
   * derived from the slug at preview time and pinned on the site row at publish.
   * ADR-0010 and INV-20.
   *
   * Optional, and an unknown id inside it falls back to the theme's own default,
   * so the renderer is safe against a record written before an option was
   * retired. Omitting it renders the theme exactly as designed, which is what
   * every test that does not care about variation gets.
   */
  presentation?: Partial<PresentationRecord>;
  /**
   * Where the claim button in the owner block points. A preview renders on the
   * tenant's own host, `<slug>.<TENANT_ROOT>`, so the claim path has to be an
   * absolute link off it rather than a same-origin `/claim/<slug>`, or the tap
   * lands on a 404 on the tenant subdomain instead of the control app.
   *
   * Optional, defaulting to `https://<CONTROL_DOMAIN>`, the same env var and
   * fallback `src/middleware.ts` uses, so every existing caller of `renderSite`
   * gets a correct link with no change to its own call site.
   */
  controlUrl?: string;
  /**
   * Stock photos already placed in this site's stock positions by the
   * pipeline (ADR-0020 decisions 3 and 5), one per position id. The renderer
   * fetches nothing and picks nothing: it draws the one whose position
   * resolves on this page under `resolveStockBand`'s skip rule, or nothing.
   * Omitted, the site renders byte for byte as it did before stock existed.
   */
  stock?: readonly StockImage[];
  /**
   * The owner's approved photos, at most one per owner slot kind, built by the
   * promote from approved `media` rows (ADR-0019 decisions 6 and 7). Each slot
   * the fixed map in `src/lib/design/owner-positions.ts` resolves on a page
   * draws its photo; every other slot draws today's plate. The renderer picks
   * nothing and fetches nothing. Omitted, the site renders byte for byte as it
   * did before owner photos existed, and so does any page none of them reach.
   */
  ownerPhotos?: OwnerPhotoMap;
  /**
   * Whether `<head>` links the tenant favicon, `/_icon/v1/...svg`, drawn from
   * the theme, the resolved accent and the business's initials
   * (`src/lib/design/favicon.ts`, BACKLOG 10c). Defaults to `FAVICON_SERVED`,
   * which stays false until that path is served on every host, because a link
   * nothing answers logs a console error on every load.
   */
  favicon?: boolean;
  /**
   * The claims contract the page copy was written and gated under (ADR-0026).
   * Absent or 1: every stored site and fixture today, rendered byte for byte
   * as before. 2: tenure and warranty are template-owned, so the renderer also
   * draws `templatePlacements(facts)` where the pack already put the section:
   * the trust bar cells, the first line of `about`, the body of `warranty`.
   * See `drawTemplates`.
   */
  claimsContract?: ClaimsContract;
}

/** Authoring notes live in the CSS template strings; none of them should ship in the page. */
export function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * A clock such as "6 a.m." or "5:30 p.m." can break after the number.
 * The space inside each clock stays non-breaking, in a headline and in body
 * copy. The space around "to" stays ordinary, so a narrow column can still
 * break a range in half. "5:30 p.m." holds at the minute, because the minute
 * is the number beside a.m. or p.m. Display only: the stored words are not
 * rewritten. The promise-row value stays a normal space; that row is kept
 * on one line by its own rule. Shop-hour tables stay "7 am".
 */
export function holdClock(text: string): string {
  return text.replace(/(\d{1,2}) (a\.m\.|p\.m\.)/g, "$1\u00a0$2");
}

function telHref(phone: string): string {
  return `tel:+1${phone.replace(/\D/g, "").slice(-10)}`;
}

/**
 * Same env var and fallback as `src/middleware.ts`'s `CONTROL_DOMAIN`. Not
 * imported from there: middleware is a Next.js edge entry point and this
 * module also runs from `scripts/preview-demo.ts` and the test suite, neither
 * of which should have to pull in `next/server` to render a page.
 */
/**
 * The control origin a preview's claim links point at: `https://<CONTROL_DOMAIN>`,
 * else the bare `https://customerready.app` (Brendan, 2026-09-29, docs/12). A
 * blank value falls back too, so a missing env var never points a claim link
 * at a host we do not serve. Read per render, not at module load.
 */
export function defaultControlUrl(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return `https://${env.CONTROL_DOMAIN?.trim().toLowerCase() || "customerready.app"}`;
}

/**
 * The slug out of a tenant's own site URL, `https://<slug>.<TENANT_ROOT>`,
 * which is how every caller of `renderSite` builds `siteUrl` today (see
 * `src/app/_lib/sites/generate.ts` and `scripts/preview-demo.ts`). Reading it
 * back out of `siteUrl` means the claim link needs no new required argument
 * threaded through callers that already have a slug: they already put it here.
 */
function slugFromSiteUrl(siteUrl: string): string {
  const host = siteUrl.replace(/^https?:\/\//, "").split(/[/?#]/)[0] ?? siteUrl;
  return host.split(".")[0] ?? host;
}

/**
 * Growth's canonical wording, `docs/copy-funnel-spec.md` section 0, defined
 * once. It reaches the checkout, receipt and account surfaces too; import it
 * from here rather than retyping it, so there is one place this sentence can
 * drift from the spec instead of several.
 *
 * Compliance condition GG-P1 (docs/03, INV-28, "Status 2026-09-27, the sprint
 * gg copy and wave A reviewed before push"): the second sentence said "the
 * ongoing work", which beside a card labeling profile work Coming reads as
 * that work (PS6 by adjacency). It now names the hosting. The first sentence
 * carries the INV-5 disclosure and is byte for byte unchanged. "The ongoing
 * work" returns, reviewed by compliance, only in the commit that ships the
 * first Google item off a Coming line. The receipt's pinned block carries this
 * as its `{disclosure_gbp}` slot, not as text, so that pin does not move.
 */
export const DISCLOSURE_GBP =
  "A Google Business Profile is free to create and manage yourself. This fee is for the site, the writing, and the hosting, not for the profile itself.";

/**
 * The private-link sentence, one constant for the preview banner, the tier
 * ladder line and the account page's published panel line (GG-P1, and INV-28
 * ruling 2026-09-27, sprint gg, items 3 and 7). Single-sourced here, because
 * the renderer cannot import app code; `src/app/_lib/billing/copy.ts`
 * re-exports it, as it does `DISCLOSURE_GBP`. True today: a preview is the
 * ADR-0008 share-token link, noindex, and 404 without the token.
 */
export const PRIVATE_LINK_ONLY = "Only people with the link can see it.";

/**
 * The preview banner's body (GG-P1, docs/copy-funnel-spec.md section 1.1). The
 * retired body promised the site would go live on the owner's word, which is
 * false to a paid tenant on the private link and barred on a priced surface
 * by item 9(c); its text is kept in the spec as the record, not here, so the
 * absence test over src/ stays exact. "Goes live" returns here, reviewed by
 * compliance, in the commit that makes a paid site public at purchase, the
 * same commit as the landing's 8.5 step 3.
 */
export const PREVIEW_BANNER_LINE = `Not public. ${PRIVATE_LINK_ONLY}`;

/**
 * The export pair, docs/copy-funnel-spec.md section 0.1, single-sourced here
 * like DISCLOSURE_GBP. INV-26 rules: two separate sentences, profile first
 * where both appear, EXPORT_PROFILE never runs alone, and no time window is
 * ever attached to EXPORT_SITE until the export flow ships and is measured.
 * ADR-0013 decided 2026-09-23, Brendan in writing: the customer buys or
 * brings their own domain, registered to them. The domain word returns in
 * this commit, per INV-26's own rule.
 *
 * INV-29 S7, compliance ruling 2026-09-25: "its content" became "the
 * writing", because read the way a buyer reads it, "content" includes every
 * image on the site, stock included. Only those two words moved. Never put
 * "content" or "the photos" back inside this ownership claim.
 */
export const EXPORT_PROFILE =
  "Exclusive control of your Google Business Profile comes back to you within 7 business days of your notice. That is Google's rule for anyone who manages a profile for a business, not a favor from us.";
export const EXPORT_SITE =
  "The site, the writing and the domain are yours. Ask and we export them to you.";
/**
 * INV-26 ruling 2026-09-27: on a tenant surface (account page, receipt, cancel
 * notices) the domain word appears only when this tenant's domain was
 * registered through us with the customer as registrant of record. Every
 * other tenant gets this: `EXPORT_SITE` with the domain clause removed and
 * nothing else changed. The tenant choice is `exportSiteSentence` in
 * `src/app/_lib/accounts/notices.ts`; the offer choice is `OFFER_EXPORT_SITE`
 * below.
 */
export const EXPORT_SITE_NO_DOMAIN = "The site and the writing are yours. Ask and we export them to you.";

/**
 * INV-26 amendment 2026-09-27 (sprint gg) and INV-28 ruling 2026-09-27 (sprint
 * gg) item 8: offer surfaces (the landing page, the claim page, the preview
 * owner block) render `EXPORT_SITE_NO_DOMAIN` until a buyer's purchase
 * includes the domain flow: ADR-0013 built, a registrar selected under the
 * INV-26 revenue-share ruling, and INV-27 items 1 to 4. This flag is the one
 * switch, read here and nowhere else. Flip it to true only in the commit that
 * ships that flow, which also re-rules the tier ladder's domain line and
 * every conditional domain sentence with it.
 */
export const PURCHASE_INCLUDES_DOMAIN_FLOW = false as boolean;
/** The site sentence of the export pair on every offer surface. Import this, never choose between the two sentences on a surface. */
export const OFFER_EXPORT_SITE: string = PURCHASE_INCLUDES_DOMAIN_FLOW ? EXPORT_SITE : EXPORT_SITE_NO_DOMAIN;

/**
 * The conditional domain sentence, one constant for every surface that says
 * it: the checkout line above the button, the receipt's `domain_line.none`
 * (the pinned `receipt` block reads this constant, byte-equal), the landing
 * page's 8.5 step 3, 8.6 answer 1 and hero panel Domain row, the claim pitch
 * and the preview owner block (INV-28 ruling 2026-09-27, sprint gg, items 1,
 * 5 and 8). Coupled the INV-26 way to ADR-0013 decisions 1, 2 and 5.
 */
export const DOMAIN_IF_WE_REGISTER = "We do not offer domain registration yet.";

const DAY_LABEL: Record<string, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Display order for the contact hours: the working week, Monday first. */
const WEEK = Object.keys(DAY_LABEL);

/**
 * The stored hours in weekday order, Monday through Sunday. Display only: the
 * stored object is not touched. Postgres jsonb keeps object keys sorted, so a
 * fact read back from the database arrives alphabetical, Friday before Monday.
 * A key that is not one of the seven day codes keeps its stored position
 * relative to other such keys and sorts after Sunday, so nothing is dropped.
 */
export function hoursInWeekOrder(hours: Record<string, string>): Array<[string, string]> {
  const rank = (d: string) => {
    const i = WEEK.indexOf(d.toLowerCase());
    return i === -1 ? WEEK.length : i;
  };
  return Object.entries(hours)
    .map((e, i) => ({ e, i }))
    .sort((a, b) => rank(a.e[0]) - rank(b.e[0]) || a.i - b.i)
    .map(({ e }) => e);
}

export const DAY_SCHEMA: Readonly<Record<string, string>> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** One opening range from a stored hours value, in 24 hour numbers. */
interface HourRange {
  readonly oh: number;
  readonly om: number;
  readonly ch: number;
  readonly cm: number;
  readonly opens: string;
  readonly closes: string;
}

/**
 * The ranges in one day's stored hours, or null when any part of the day is
 * not a clear 24 hour range. All or nothing (issue #485): reading half of a
 * split shift ("8:00-12:00, 1:00-5:00") would claim the business closes at
 * noon. The same reading drives the markup and the page, so neither states a
 * time the other would not.
 *
 * Not clear, so null:
 * - not `H:MM-H:MM` at all ("by appointment");
 * - out of range ("25:00-99:99", "9:00-17:60"); 24:00 is allowed only as a close;
 * - closes at or before it opens, unless it opens in 24 hour evening time
 *   ("22:00-02:00" is an overnight shift; "8:00-5:00" and "12:00-5:00" are
 *   12 hour times);
 * - opens 1 to 6 with no leading zero and closes by 12 ("1:00-5:00" reads as
 *   1 pm to 5 pm as easily as 1 am to 5 am). "01:00-05:00" and "06:00-12:00"
 *   state 24 hour time, and the hours editor saves that shape.
 */
export function clearHourRanges(value: string): HourRange[] | null {
  const range = /^(\d{1,2}):(\d{2})\s*(?:-|\u2013|to)\s*(\d{1,2}):(\d{2})$/i;
  const out: HourRange[] = [];
  for (const part of value.trim().split(/\s*,\s*/)) {
    const m = range.exec(part);
    if (!m) return null;
    const [oh, om, ch, cm] = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
    if (oh > 23 || om > 59 || cm > 59 || ch > 24 || (ch === 24 && cm !== 0)) return null;
    const open = oh * 60 + om;
    const close = ch * 60 + cm;
    if (close <= open && oh < 13) return null;
    if (oh >= 1 && oh <= 6 && m[1]!.length === 1 && ch <= 12) return null;
    const pad = (h: string, mm: string) => `${h.padStart(2, "0")}:${mm}`;
    out.push({ oh, om, ch, cm, opens: pad(m[1]!, m[2]!), closes: pad(m[3]!, m[4]!) });
  }
  return out;
}

/**
 * openingHoursSpecification from stored hours. Only a day whose every range
 * is clear (see `clearHourRanges`) becomes structured data; any other day is
 * left off the markup rather than guessed, and shows on the page as written.
 */
export function openingHoursSpecification(hours: Record<string, string> | undefined): Array<Record<string, string>> {
  if (!hours) return [];
  const out: Array<Record<string, string>> = [];
  for (const [day, value] of hoursInWeekOrder(hours)) {
    const dayOfWeek = DAY_SCHEMA[day.toLowerCase().slice(0, 3)];
    if (!dayOfWeek) continue;
    for (const r of clearHourRanges(value) ?? []) {
      out.push({ "@type": "OpeningHoursSpecification", dayOfWeek, opens: r.opens, closes: r.closes });
    }
  }
  return out;
}

/**
 * The site's LocalBusiness markup with the owner's stored hours (issue #478,
 * J5): Google lists openingHoursSpecification as recommended, and the same
 * hours are drawn on the page from the same facts. Only unambiguous ranges
 * are written (see `openingHoursSpecification`); none means none is claimed.
 */
function homeBusinessJsonLd(facts: BusinessFacts, siteUrl: string, packId: SitePlan["pack"]): Record<string, unknown> {
  const json = localBusinessJsonLd(facts, siteUrl, packId);
  const spec = openingHoursSpecification(facts.hours);
  return spec.length > 0 ? { ...json, openingHoursSpecification: spec } : json;
}

/**
 * Share tags (issue #478, P1): what a link preview shows when the page is
 * pasted into a text, a post or a chat. Same title and description as the
 * page; `og:url` is the canonical link, and the site route moves both to the
 * canonical origin together (`withCanonical`). The image (issue #485) is the
 * generated card on our own origin (`./share-card`): never an owner photo
 * (INV-14) and never stock (qa-rendered S5). Exported for the sample
 * document, which replaces these with its own labelled tags.
 */
export function shareTags(page: Pick<SitePage, "path" | "title" | "metaDescription">, siteUrl: string, card: ShareCard | null = null): string {
  const tags = `<meta property="og:type" content="website">
<meta property="og:title" content="${esc(page.title)}">
<meta property="og:description" content="${esc(page.metaDescription)}">
<meta property="og:url" content="${esc(siteUrl + (page.path === "/" ? "" : page.path))}">`;
  if (card === null) return tags;
  const image = esc(siteUrl + SHARE_CARD_PATH);
  return `${tags}
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="${SHARE_CARD_SIZE.width}">
<meta property="og:image:height" content="${SHARE_CARD_SIZE.height}">
<meta property="og:image:alt" content="${esc(card.alt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${image}">`;
}

/** A document with the card's tags taken out: every site that is not a paying customer's (`app/_lib/share-card/paying`). */
export function withoutShareImage(html: string): string {
  return html.replace(/<meta (?:property="og:image(?::[a-z_]+)?"|name="twitter:(?:card|image)") content="[^"]*">\n?/g, "");
}

/** The renderer's share-tag block, as `shareTags` writes it. */
export const SHARE_TAGS = /<meta property="og:type" content="website">\n<meta property="og:title" content="[^"]*">\n<meta property="og:description" content="[^"]*">\n<meta property="og:url" content="[^"]*">\n?(?:<meta property="og:image" content="[^"]*">\n<meta property="og:image:width" content="\d+">\n<meta property="og:image:height" content="\d+">\n<meta property="og:image:alt" content="[^"]*">\n<meta name="twitter:card" content="summary_large_image">\n<meta name="twitter:image" content="[^"]*">\n?)?/;

const money = (n: number) => `$${n.toLocaleString("en-US")}`;

/**
 * One clock time from a stored 24 hour value, the way a US reader says it:
 * "7 am", "7:30 am", "5 pm", "noon", "midnight". Noon and midnight are words
 * because "12 pm" and "12 am" are the two times US readers most often misread.
 * Returns null for anything that is not a real time, so the caller can fall
 * back to the stored text rather than print a guess.
 */
export function clockTime(h: number, m: number): string | null {
  if (h > 24 || m > 59 || (h === 24 && m > 0)) return null;
  if (m === 0 && (h === 0 || h === 24)) return "midnight";
  if (m === 0 && h === 12) return "noon";
  const hour = h % 12 === 0 ? 12 : h % 12;
  const suffix = h < 12 || h === 24 ? "am" : "pm";
  return `${hour}${m === 0 ? "" : `:${String(m).padStart(2, "0")}`} ${suffix}`;
}

/**
 * Opening hours for display, "7 am to 5 pm" (Brendan's ruling 2026-09-26,
 * audit item 12). Display only: the stored fact is not touched, and the
 * structured data and the export read the stored value.
 *
 * Only an unambiguous shape is rewritten: one or more `H:MM-H:MM` ranges on
 * the 24 hour clock, separated by commas, with a hyphen, an en dash or "to"
 * between the two times. Minutes are required on both sides, because "9-5"
 * read as 24 hour time is nine in the morning to five in the morning and we
 * would be printing a guess. `00:00-24:00` (or to 23:59) is "Open 24 hours".
 * Anything else, "closed", "by appointment", an owner's own wording, a value
 * already in am and pm, renders as stored with only its first letter raised,
 * so a word the owner gave us is never dropped or reworded.
 */
export function formatHours(value: string): string {
  const stored = value.trim();
  const asStored = stored.charAt(0).toUpperCase() + stored.slice(1);
  // Issue #485: a day that is not clear 24 hour time ("8:00-5:00",
  // "12:00-5:00") is shown as the owner wrote it, never as "8 am to 5 am".
  const ranges = clearHourRanges(stored);
  if (ranges === null) return asStored;
  const out: string[] = [];
  for (const { oh, om, ch, cm } of ranges) {
    if (ranges.length === 1 && oh === 0 && om === 0 && ((ch === 24 && cm === 0) || (ch === 23 && cm === 59))) {
      return "Open 24 hours";
    }
    const opens = clockTime(oh, om);
    const closes = clockTime(ch, cm);
    if (!opens || !closes || (oh === ch && om === cm)) return asStored;
    out.push(`${opens} to ${closes}`);
  }
  return out.join(", ");
}

/* -------------------------------------------------------------------------- */
/* Small parts                                                                 */
/* -------------------------------------------------------------------------- */

function stars(rating: number): string {
  const full = Math.round(rating);
  return `<span class="stars" role="img" aria-label="${rating.toFixed(1)} out of 5">${"★".repeat(full)}<span class="star-off">${"★".repeat(5 - full)}</span></span>`;
}

function eyebrow(t: Theme, text: string | undefined): string {
  if (!t.layout.eyebrows || !text) return "";
  return `<p class="eyebrow">${esc(text)}</p>`;
}

function actionHtml(action: Action, variant: "solid" | "ghost"): string {
  return `<a class="btn ${variant} act-${action.kind}" href="${esc(action.href)}"><span>${esc(action.label)}</span></a>`;
}

/** Case and whitespace blind, so "Get my free  estimate" is the free label too. */
function sameLabel(a: string, b: string): boolean {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}

/**
 * The action row. When the record carries a free offer with terms, every
 * action that draws the free label is set in one plate with the terms directly
 * under it: the conditions sit at the outset of the offer, visible, in the same
 * row, never a tooltip or a footnote. 16 CFR 251.1(c), KK7-F1. The terms are
 * the record's own words, escaped, and nothing is drawn when the record has
 * none, so a page without an offer is byte for byte what it was.
 */
function actionsHtml(ctx: Ctx, section: Section, fallback?: Action): string {
  const list = section.actions.length > 0 ? section.actions : fallback ? [fallback] : [];
  if (list.length === 0) return "";
  const offer = ctx.offer;
  return `<div class="actions">${list
    .map((a, i) => {
      const btn = actionHtml(a, i === 0 ? "solid" : "ghost");
      if (!offer || !sameLabel(a.label, offer.label)) return btn;
      ctx.termsDrawn = true;
      return `<div class="offer">${btn}<p class="offer-terms">${esc(offer.terms)}</p></div>`;
    })
    .join("")}</div>`;
}

/**
 * The offer plate, emitted only on a page that drew one. The terms take the
 * plate's width rather than setting it, so they read as the button's own
 * caption; the plate has a floor so a long condition is not a narrow column.
 * The terms sit closer to their button than to the next action, so on a
 * wrapped row they cannot be read as the caption of the button below. A
 * button sharing the row keeps its own height rather than stretching to the
 * plate's, which turned the pill into an oval.
 * Colour is the ground's own text: `ink` here, and the hero, inverted and
 * closing bands re-colour every paragraph to their tested prose colour with
 * higher specificity, so no new pair is introduced.
 */
function offerTermsCss(t: Theme): string {
  /* What the outlined button adds to its height over the solid one in each
     depth treatment, which the stretched row used to hide. The plate's button
     carries the same in a transparent border, so the two still match. */
  const edge = {
    cut: "calc(var(--bw) - 2px)",
    engrave: "",
    lift: "2px",
    frame: "1px",
    step: "var(--bw)",
    drop: "2px",
    flat: "1px",
    slab: "var(--bw)",
  }[t.shape.depth];
  return `
.offer{display:grid;gap:6px;min-width:min(100%, 19rem);margin-bottom:10px}
.offer-terms{width:0;min-width:100%;margin:0;font-size:15px;line-height:1.45;color:var(--ink)}
.actions>.btn{align-self:flex-start}${edge ? `\n.offer>.btn.solid{border:${edge} solid transparent}` : ""}`;
}

/**
 * Who measured the rating, in the only words we are allowed to use for it.
 *
 * A star average with a count beside it is a measurement claim about a real
 * business, so the page prints it only when it can name who did the measuring.
 * A live Business Profile aggregate is Google's and says so. An owner supplied
 * count is the owner's own claim and is labelled as the owner's, because a self
 * reported number set in the same plate as a platform average is read as a
 * platform average. An invented aggregate gets no line at all: relabelling
 * "87 Google reviews" to "87 reviews" keeps the whole claim and drops only the
 * part a reader could have checked, which is the wrong half to drop.
 *
 * Returns null when there is nothing honest to print, and every caller treats
 * null as "render no attribution", never as "render the number bare".
 * INV-22, and the provenance correction of 2026-09-21.
 */
function reviewAttribution(proof?: ProofFeed): { label: string; summary: string } | null {
  if (!proof?.averageRating || !proof.reviewCount) return null;
  const n = proof.reviewCount;
  switch (proof.aggregateProvenance) {
    case "gbp_live":
      return { label: `${n} Google reviews`, summary: `from ${n} Google reviews` };
    case "owner_supplied":
      return {
        label: `${n} reviews, owner reported`,
        summary: `from ${n} reviews, as reported by the owner`,
      };
    default:
      return null;
  }
}

/**
 * The proof plate: rating, count, and the two hardest verifiable numbers.
 *
 * It was a run of bold words on a hairline, which is what a caption looks like.
 * It is now a plate of value over label cells with hairlines between them, so
 * the numbers are the largest thing in the row and the strip reads as a spec
 * panel rather than a sentence. Same three facts, same source, nothing added.
 *
 * The rating leads when it can be attributed and is simply absent when it
 * cannot. Nothing is promoted into the empty slot: the obvious candidate, the
 * confirmed jobs figure, is the number the trust bar one screen below already
 * carries, and the same figure twice in two screens under two labels reads as
 * a template stutter. The plate is a grid of content sized cells, so two cells
 * close up rather than leaving a hole. A shorter honest plate is the correct
 * output when the only thing we could have added is a repeat.
 */
/**
 * The phone measure of one proof chip, in characters, for the chip themes
 * (foundry's `lift`), where two chips share a row at 390. Measured on the
 * rendered page: a chip there has 138px of content, which holds about 16
 * characters of the 11px uppercase letterspaced label, and 12 of the 19px
 * value. The estimate errs short on purpose: a false positive costs one chip
 * a row of its own, a false negative is a label stacked a word to a line.
 */
const CHIP_LABEL_CHARS = 16;
const CHIP_VALUE_CHARS = 12;

/** Lines a label takes at `width` characters, wrapping on spaces the way the browser does. */
export function wrappedLines(text: string, width: number): number {
  let lines = 0;
  let used = Infinity;
  for (const word of text.trim().split(/\s+/).filter(Boolean)) {
    if (used + 1 + word.length <= width) {
      used += 1 + word.length;
      continue;
    }
    /* A new line; a word longer than the measure breaks across lines of its own. */
    lines += Math.ceil(word.length / width);
    used = ((word.length - 1) % width) + 1;
  }
  return Math.max(1, lines);
}

/**
 * One proof cell. A cell whose label would wrap past two lines in a chip, or
 * whose value would not fit one line, is marked to take a full row (Brendan's
 * ruling 2026-09-26, audit item 15): "Michigan Residential Builder" set a
 * word to a line beside "1998" read as a column of fragments. The mark is an
 * attribute rather than a class, so the markup stays identical across themes;
 * only the chip theme styles it, because the other four already give every
 * cell a full row on a phone and size cells to content once there is width.
 */
function proofCell(valueHtml: string, valueText: string, label: string): string {
  const long = wrappedLines(label, CHIP_LABEL_CHARS) > 2 || valueText.length > CHIP_VALUE_CHARS;
  return `<span class="ps-item"${long ? ' data-span="row"' : ""}><span class="ps-v">${valueHtml}</span><span class="ps-l">${esc(label)}</span></span>`;
}

function proofStrip(facts: BusinessFacts, proof?: ProofFeed): string {
  const cells: string[] = [];
  const attribution = reviewAttribution(proof);
  if (attribution && proof?.averageRating) {
    const n = proof.averageRating.toFixed(1);
    /* The five stars sit beside the number and are counted with it. */
    cells.push(proofCell(`${n} ${stars(proof.averageRating)}`, `${n} *****`, attribution.label));
  }
  // Never a placeholder: a licence is drawn only with a number someone can look up (CR #66 v6).
  const licence = facts.licenses.find((l) => (l.number ?? "").trim() !== "");
  if (licence) {
    cells.push(proofCell(`#${esc(licence.number!)}`, `#${licence.number!}`, licence.kind));
  }
  /* ADR-0026: the tenure cell is a fixed template, drawn from the record under every contract. */
  const established = establishedCell(facts);
  if (established) {
    cells.push(proofCell(established.value, established.value, established.label));
  }
  if (cells.length === 0) return "";
  return `<div class="proofstrip">${cells.join("")}</div>`;
}

/**
 * The brand lockup.
 *
 * The business name used to be a 17px text node sitting beside a nav, which is
 * how a directory entry is set, not how a business is. It is now a mark: a
 * monogram plate, the name, and the town under it. This is the first thing on
 * the first phone viewport, and the first viewport is the entire pitch.
 */
function brandLockup(facts: BusinessFacts): string {
  /* City only. City plus region truncated under a serif name at 390 in the
     theme with the widest call button, and the region is already in the hero
     eyebrow, the footer address and the structured data. A truncated lockup is
     worse than a shorter one. */
  const sub = facts.city ?? "";
  return `<a class="brand" href="/">
    <span class="bmark" aria-hidden="true">${esc(monogram(facts.displayName))}</span>
    <span class="btext"><span class="bname">${esc(facts.displayName)}</span>${sub ? `<span class="bsub">${esc(sub)}</span>` : ""}</span>
  </a>`;
}

/**
 * The hero mark. One theme shows it, the rest hide it in CSS, so the markup
 * stays identical across themes. `aria-hidden` because the name is already in
 * the header, the footer and the structured data, and a third reading of it is
 * noise to anyone listening rather than looking.
 */
function heroMark(facts: BusinessFacts): string {
  const mark = establishedMark(facts);
  return `<div class="heromark" aria-hidden="true">
    <span class="hm-mark">${esc(monogram(facts.displayName))}</span>
    <span class="hm-name">${esc(facts.displayName)}</span>
    ${mark ? `<span class="hm-est">${esc(mark)}</span>` : ""}
  </div>`;
}

/* -------------------------------------------------------------------------- */
/* Sections                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * What goes in this slot, in the owner's words.
 *
 * The asks already exist in `src/lib/photos/slots.ts`, written for a person
 * reading them on a phone next to a truck. Reusing them here means the empty
 * slot on the preview and the question on the upload page say the same thing,
 * which is what turns a gap into an instruction.
 */
function slotAsk(ctx: Ctx, kinds: string[]): string | undefined {
  if (!ctx.preview) return undefined;
  const slot = slotsFor(ctx.industry.id).find((s) => kinds.includes(s.kind));
  return slot?.ask;
}

/**
 * Everything a section needs that is not the section. Threaded rather than
 * passed piecemeal because two of these, the pack and whether this is a preview,
 * now reach the photo slots, and a seven argument function is how a renderer
 * starts rotting.
 */
interface Ctx {
  t: Theme;
  facts: BusinessFacts;
  industry: ReturnType<typeof pack>;
  /** True on a share link. The owner is reading it, so empty slots name their ask. */
  preview: boolean;
  proof?: ProofFeed;
  /** The owner photos this page draws, in document order. Absent when no map was passed. */
  photos?: OwnerPhotoPage;
  /** The path of the page being rendered, so a service page's hero plate can name its own service. */
  path: string;
  /** Grain layers drawn so far on this page, so each filter id is unique. */
  grains: number;
  /** The free label and its recorded terms, only when the record carries both. KK7-F1. */
  offer?: { label: string; terms: string };
  /** Set when an action drew the offer plate, so its rules are emitted. */
  termsDrawn?: boolean;
  /**
   * The pack's quote form (ADR-0028), resolved by `leadFormFor` with the
   * record's practice area, or null where the pack or area draws none. The
   * renderer chooses nothing here: the pack does.
   */
  leadForm: LeadForm | null;
  /** This page's last section, so a band can tell it is last (`leadFormGoesHere`'s home close). */
  lastSection?: Section;
  /** Every page path the site has: a site with no /contact draws the contact placement on its home page. */
  sitePaths: readonly string[];
  /** Set once the form is drawn, so a page never carries two, and so its rules are emitted. */
  leadDrawn?: boolean;
  /** Issue #196: the composition a direction theme draws; absent on the five themes that draw none. */
  direction?: Direction;
  /** The page's trust bar, when the direction folds it into the hero as the promise row. */
  heroTrust?: Section;
  /** Contract 2's template cells, so a folded trust bar sets them as the band would. */
  templateCells: ReadonlySet<TrustSignal>;
  /** True when this page carries a pricing band of its own, so the direction's board is not drawn. */
  pageHasPricing: boolean;
  /** The gallery band `pairPlaceFor` added for the one owner pair, so its block draws the pair with no job list. */
  pairPlace?: Section;
}

/**
 * Whether this band is where the quote form goes on this page: the pack's
 * placement as `leadFormGoesHere` resolves it (ADR-0028 decision 1, the one
 * rule the rendered gate also reads), and only the first such band, so a page
 * never carries two. Pure: `leadFormAt` draws and marks it drawn.
 */
function leadFormHere(ctx: Ctx, section: Section): boolean {
  const form = ctx.leadForm;
  if (!form || ctx.leadDrawn) return false;
  return leadFormGoesHere(form, ctx.sitePaths, { path: ctx.path, sectionKind: section.kind, isLastSection: section === ctx.lastSection });
}

/** The quote form, drawn in this band if it goes here, else nothing, so every other page is byte for byte unchanged. */
function leadFormAt(ctx: Ctx, section: Section): string {
  if (!leadFormHere(ctx, section) || !ctx.leadForm) return "";
  ctx.leadDrawn = true;
  return leadFormHtml(ctx.leadForm, ctx.facts, telHref);
}

/**
 * The call stays the primary action on a close that carries the form
 * (`leadFormGoesHere`: "the form sits below that band's actions"). When the
 * written actions name no call and a phone is on record, the hero's own
 * fallback, "Call {phone}" to the number on record, joins them, so it is
 * drawn above the form. Any other band, or a close without the form, is as
 * written.
 */
function closeActions(ctx: Ctx, section: Section): Section {
  const phone = ctx.facts.phone;
  if (section.kind !== "cta" || !phone || !leadFormHere(ctx, section)) return section;
  if (section.actions.some((a) => a.kind === "call" || a.href.startsWith("tel:"))) return section;
  return { ...section, actions: [...section.actions, { label: `Call ${phone}`, href: telHref(phone), kind: "call" }] };
}

/**
 * One owner photo as a picture element: AVIF then WebP, every width the
 * approval made, width and height from the master so the box is reserved
 * before a byte arrives, and the record's alt verbatim.
 *
 * No credit line, and none belongs here: an owner photo is the owner's own,
 * so it names no photographer and links nowhere. Since 2026-09-26 the stock
 * band carries no visible credit either (INV-29 bound 6 amendment).
 *
 * The hero is eager with `fetchpriority="high"` (ADR-0019 decision 7): at
 * desktop widths it is in the first viewport and is the largest paint.
 * Everything else is lazy. The slot's own CSS box sets the aspect and the
 * image covers it from the centre; a focal point is a Phase 2 operator field.
 */
export function ownerPicture(photo: OwnerPhotoRender, sizes: string, eager: boolean): string {
  const srcset = (set: OwnerVariantSet) =>
    ownerVariantWidthsIn(set)
      .map((w) => `${esc(set[w]!)} ${w}w`)
      .join(", ");
  const widths = ownerVariantWidthsIn(photo.variants.webp);
  const fallbackWidth = widths.includes(1280) ? 1280 : widths[widths.length - 1]!;
  const load = eager ? 'loading="eager" fetchpriority="high"' : 'loading="lazy"';
  return `<picture>
    <source type="image/avif" srcset="${srcset(photo.variants.avif)}" sizes="${sizes}">
    <source type="image/webp" srcset="${srcset(photo.variants.webp)}" sizes="${sizes}">
    <img src="${esc(photo.variants.webp[fallbackWidth]!)}" width="${Math.round(photo.width)}" height="${Math.round(photo.height)}" alt="${esc(photo.alt)}" ${load} decoding="async">
  </picture>`;
}

/** The rendered width of the hero panel per hero layout, for `sizes`. From the stylesheet's own measures. */
const HERO_SIZES: Record<Theme["layout"]["hero"], string> = {
  stacked: "(min-width:1140px) 1100px, calc(100vw - 40px)",
  panel: "(min-width:820px) 780px, calc(100vw - 40px)",
  split: "(min-width:1140px) 510px, (min-width:760px) 45vw, calc(100vw - 40px)",
  card: "(min-width:940px) 900px, calc(100vw - 40px)",
  /* Issue #196. The promise and offer photos take the narrow column of a
     split; the bleed photo takes half the viewport at any width over 760. */
  promise: "(min-width:1140px) 480px, (min-width:760px) 42vw, calc(100vw - 40px)",
  bleed: "(min-width:760px) 50vw, 100vw",
  offer: "(min-width:1140px) 480px, (min-width:760px) 42vw, calc(100vw - 40px)",
};

/**
 * The hero image slot.
 *
 * Empty is the normal state: real photography is the largest gap in the system
 * and a stock photo of a stranger's house is worse than an honest panel, because
 * the visitor is deciding whether these are real people who will turn up. So the
 * panel is drawn: the theme's own texture, the monogram cut into it, and a plate
 * naming the photograph that belongs here. When the owner sends it, it drops in
 * behind all of this without a layout change.
 */
function visual(ctx: Ctx, section: Section): string {
  if (section.imageSlot) {
    const photo = ctx.photos?.hero();
    if (photo) {
      /* The filled panel is the photograph and nothing on it: the trade, the
         town and the ask were standing in for it. Text over an image nobody
         has seen needs a contrast proof per theme, which is why the stock band
         carries none either. */
      return `<div class="visual photo">${ownerPicture(photo, HERO_SIZES[ctx.t.layout.hero], true)}</div>`;
    }
  }
  /* The town is already the hero's eyebrow in the themes that set one, a few
     pixels from the plate; printed twice it reads as a template stutter. */
  const eyebrowTown = Boolean(ctx.t.layout.eyebrows && ctx.facts.city && section.eyebrow?.toLowerCase().includes(ctx.facts.city.toLowerCase()));
  return typePlate(ctx, section.imageSlot ? slotAsk(ctx, ["hero", "crew", "interior", "exterior"]) : undefined, eyebrowTown);
}

/** A slug of a confirmed service name, the way the pipeline names a service page's path. */
const slugOf = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * The type plate. docs/05 section 7.0, sprint kk.
 *
 * The hero of a business with no photographs used to be a panel with the
 * monogram cut into it, or, where the hero had no image slot at all, nothing:
 * an empty right half at 1280 and a screen of blank above the name at 390.
 * It is now the trade and the town set as a sign, large, in the theme's own
 * heading face and signature, with the trade's drawn icon cut into it where
 * the monogram was. Nothing on it is new copy. The trade word is the lookup
 * table's noun for a confirmed service ("Roofing" for "Roof replacement") or
 * a confirmed service name as stored; on a service page it is that page's own
 * service; the town is `city` and `region` from the record. The model chose
 * none of it and wrote none of it (hard rule 9, INV-9).
 *
 * In a preview whose hero has a photo slot the plate still names the photo it
 * is waiting for, in the owner's words, the way the old panel did. A hero with
 * no photo slot has no ask: no owner photo could ever land there.
 */
function typePlate(ctx: Ctx, ask: string | undefined, townInEyebrow = false): string {
  const { facts, industry } = ctx;
  const service = ctx.path === "/" ? undefined : facts.services.find((s) => ctx.path.slice(1).split("/").some((seg) => seg.includes(slugOf(s.name)) && slugOf(s.name).length > 0));
  const mark = service ? { word: service.name.length <= 24 ? service.name : undefined, icon: iconFor(industry.id, service.name) } : tradeMark(industry.id, facts.services);
  const place = [facts.city, facts.region].filter(Boolean).join(", ");
  const town = townInEyebrow && mark.word ? "" : place;
  const label = [mark.word, place].filter(Boolean).join(", ") || facts.displayName;
  /* Three sizes by length, so "Roofing" sets like a sign and "Garage doors"
     still fits a 390 phone on one line. */
  const n = mark.word?.length ?? 0;
  const size = n > 13 ? " long" : n > 8 ? " mid" : "";
  return `<div class="visual tplate" role="img" aria-label="${esc(label)}">
    <span class="visual-tex" aria-hidden="true"></span>
    <span class="visual-mark" aria-hidden="true">${iconSvg(mark.icon, "vm-ico")}</span>
    <span class="tp-body">${mark.word ? `<span class="tp-word${size}">${esc(mark.word)}</span>` : ""}${town ? `<span class="tp-town">${esc(town)}</span>` : ""}</span>
    ${ask ? `<span class="visual-note">${esc(ask)}</span>` : ""}
  </div>`;
}

/**
 * The type plate's size cap from 760 up, in cqi of the plate (#398): the
 * longest word of its size class must fit the plate on one line. An
 * uppercase heading face sets wider, so it gets the smaller cap.
 */
export function tpCap(t: { font: { headingTransform: "none" | "uppercase" } }): { word: number; mid: number } {
  return t.font.headingTransform === "uppercase" ? { word: 17, mid: 10.5 } : { word: 21, mid: 14 };
}

/** One grain layer for a ground, with a page-unique filter id. docs/05 5.5. */
function grain(ctx: Ctx): string {
  ctx.grains += 1;
  return grainSvg(ctx.t, `grain-${ctx.grains}`);
}

function hero(ctx: Ctx, section: Section): string {
  const { t, facts, proof } = ctx;
  const lead = section.body ? `<p class="lead">${esc(holdClock(section.body))}</p>` : "";
  const fallback: Action | undefined = facts.phone
    ? { label: `Call ${facts.phone}`, href: telHref(facts.phone), kind: "call" }
    : undefined;
  /* Issue #196: a direction that folds the trust bar draws it here, under the
     actions, as the promise row: the same cells the band would set. */
  const promiseRow = ctx.heroTrust ? trustBar(ctx.heroTrust, ctx.templateCells) : "";
  const copy = `<div class="hero-copy">
    ${heroMark(facts)}
    ${eyebrow(t, section.eyebrow)}
    <h1>${esc(holdClock(section.heading))}</h1>
    ${lead}
    ${actionsHtml(ctx, section, fallback)}
    ${takeawaysBlock(section)}
    ${proofStrip(facts, proof)}
    ${promiseRow}
  </div>`;

  // The signature edge, full bleed, once per page, directly under the header.
  // It is the first colour a prospect sees after the business name and it is a
  // different object in every theme.
  const edge = `${grain(ctx)}<span class="hero-edge" aria-hidden="true"></span>`;
  const vis = visual(ctx, section);
  /* A hero with no photo slot is the lean case, the median prospect: its type
     plate leads on a phone and takes the room a centred short hero left empty
     above the name (docs/05 7.0). */
  const lean = section.imageSlot ? "" : " lean";

  if (t.layout.hero === "split") {
    return `<section class="hero split${lean}">${edge}<div class="wrap grid">${copy}${vis}</div></section>`;
  }
  /* Issue #196: the three direction heroes. The photo sits in a wrapper so a
     badge (promise) or the offer coupon slot (offer) can sit on it; the
     bleed hero's wrapper is the half the photo fills. The badge's words are
     the type plate's own lookup, the trade word and the town, never copy. */
  if (t.layout.hero === "promise" || t.layout.hero === "bleed" || t.layout.hero === "offer") {
    const d = ctx.direction;
    let stamp = "";
    /* The badge sits on a photograph only. On the type plate it repeats the
       plate's own trade word and town and, rotated over the plate's corner,
       covers them: "umbing" and "OMA, AZ" on a contact page at 1280. The
       plate already says both, so a plate hero draws no badge. */
    const onPhoto = vis.startsWith('<div class="visual photo"');
    if (d?.stamp && onPhoto) {
      const mark = tradeMark(ctx.industry.id, facts.services);
      const word = mark.word ?? facts.displayName;
      const town = facts.city ?? "";
      stamp = `<span class="stamp" aria-hidden="true">${esc(word)}${town ? `<small>${esc(town)}</small>` : ""}</span>`;
    }
    const slot = d?.couponSlot ? OFFER_SLOT_HTML : "";
    return `<section class="hero ${t.layout.hero}${lean}">${edge}<div class="wrap grid">${copy}<div class="vis-wrap">${vis}${stamp}${slot}</div></div></section>`;
  }
  if (t.layout.hero === "panel") {
    return `<section class="hero panel${lean}">${edge}<div class="wrap">${copy}${vis}</div></section>`;
  }
  if (t.layout.hero === "card") {
    return `<section class="hero card${lean}">${edge}<div class="wrap">${copy}${vis}</div></section>`;
  }
  return `<section class="hero stacked${lean}">${edge}<div class="wrap">${copy}${vis}</div></section>`;
}

/**
 * The phone measure of one trust bar label, in characters. Measured on the
 * rendered page at 390: a half cell holds 16 to 19 characters of the 11px
 * uppercase letterspaced label, fewer in the right hand cell, which carries
 * the divider's padding. Errs short, as CHIP_LABEL_CHARS does.
 */
const TB_LABEL_CHARS = 18;

function trustBar(section: Section, templateCells: ReadonlySet<TrustSignal> = new Set()): string {
  if (section.signals.length === 0) return "";
  return `<section class="trustbar"><div class="wrap">
    ${section.signals
      .map((s) => {
        /* A template cell (contract 2) whose label would stack past two lines
           in a half cell takes a full row on a phone instead, the proof chip
           rule (audit item 15). Model cells are untouched. */
        const row = templateCells.has(s) && wrappedLines(s.label, TB_LABEL_CHARS) > 2;
        return `<div class="tb-item"${row ? ' data-span="row"' : ""}><strong>${esc(s.value)}</strong><span>${esc(s.label)}</span></div>`;
      })
      .join("")}
  </div></section>`;
}

/**
 * The CSS for a full row template cell in the trust bar, emitted only on a
 * page that draws one, so a contract 1 page's stylesheet is byte for byte as
 * before. At desktop width the cell takes what is left of the bar's row and
 * wraps its label inside it, rather than dropping to a second row of one. Colour and rule are the trust bar's own: accent-ink on accent, the
 * pair every theme and accent is already held to at AA.
 */
function templateCellCss(): string {
  return `
@media (max-width:759px){
  .tb-item[data-span="row"]{grid-column:1/-1;border-left:0;padding-left:0}
  .tb-item[data-span="row"]:nth-child(2){border-top:1px solid color-mix(in srgb, var(--accent-ink) 32%, transparent)}
}
@media (min-width:760px){.tb-item[data-span="row"]{flex:1 1 0;min-width:10rem}}`;
}

/**
 * Claims contract 2: the template-owned facts drawn into the page the pack
 * already laid out (ADR-0026 decisions 1 and 2). Every string comes from
 * `templatePlacements(facts)`; nothing here writes a word of its own, and no
 * section is added or moved, so a page without a trust bar, an `about` or a
 * `warranty` section draws none of these.
 *
 *   - trust bar: the template cells follow the model's own signals, in the
 *     existing cell component. Under contract 2 the gate blocks a model signal
 *     sourced from a template-owned field, so these are the only tenure and
 *     warranty cells on the bar. A cell the hero's proof strip already draws
 *     on this page is not drawn again: the proof strip carries "{year}" over
 *     "Established" in every hero, and the same cell twice, one screen apart,
 *     is the template stutter `proofStrip` exists to avoid. In practice that
 *     leaves the warranty cell, and tenure on a page with no hero.
 *   - `about`: "Founded in {year}." opens the section lead, ahead of the
 *     model's body in the same paragraph, so it is the first line read and
 *     takes the lead's existing type and spacing.
 *   - `warranty`: the warranty verbatim is the section lead. Contract 2 gives
 *     this section a heading and an eyebrow only, so the lead is the record.
 *
 * The result is a page, not markup, so everything downstream (the band
 * alternation, the stock band's neighbor test in `claimInSection`, the owner
 * photo positions) judges the page as it will actually read.
 */
export function drawTemplates(
  page: SitePage,
  facts: BusinessFacts,
): { page: SitePage; cells: ReadonlySet<TrustSignal> } {
  const placed = templatePlacements(facts);
  const tenure = placed.proofStrip;
  const isTenure = (c: { value: string; label: string }) =>
    tenure !== null && c.value === tenure.value && c.label === tenure.label;
  const hasHero = page.sections.some((s) => s.kind === "hero");
  /* Every trust bar template is tenure or the warranty cell ("Warranty" or,
     KK21-G1, "Guarantee"), so the source field is one of the two. */
  const cells: TrustSignal[] = placed.trustBar
    .filter((c) => !(hasHero && isTenure(c)))
    .map((c) => ({ ...c, sourceField: isTenure(c) ? "yearFounded" : "warranty" }));
  const sections = page.sections.map((section): Section => {
    if (section.kind === "trust_bar" && cells.length > 0) {
      return { ...section, signals: [...section.signals, ...cells] };
    }
    if (section.kind === "about" && placed.aboutFirstLine) {
      const rest = section.body?.trim();
      return { ...section, body: rest ? `${placed.aboutFirstLine} ${rest}` : placed.aboutFirstLine };
    }
    if (section.kind === "warranty" && placed.warrantySectionBody) {
      return { ...section, body: placed.warrantySectionBody };
    }
    return section;
  });
  return { page: { ...page, sections }, cells: new Set(cells) };
}

/** The section kinds whose items are services, and so carry the trade icon for their title. */
const ICON_KINDS = new Set<string>(["services", "specialties"]);

function itemList(ctx: Ctx, section: Section): string {
  const { t } = ctx;
  if (section.items.length === 0) return "";
  /* Steps are a drawn timeline: numbered nodes on a rule that runs down the
     list on a phone and across it at desktop width (docs/05 4.2). */
  const steps = section.kind === "process" || section.kind === "new_patient";
  const style = steps ? "numbered" : t.layout.list;
  const icons = ICON_KINDS.has(section.kind);
  const entries = section.items
    .map((item, i) => {
      const n = String(i + 1).padStart(2, "0");
      const meta = item.meta ? `<span class="meta">${esc(item.meta)}</span>` : "";
      const text = item.text ? `<p>${esc(holdClock(item.text))}</p>` : "";
      /* The icon is picked by the lookup table from the service's own title,
         never by the model, and it is decoration beside that title. */
      const ico = icons ? iconSvg(iconFor(ctx.industry.id, item.title), "ico svc-ico") : "";
      const head = `<h3>${ico}${esc(item.title)}${meta}</h3>`;
      if (style === "numbered") {
        return `<li><span class="num" aria-hidden="true">${n}</span><div>${head}${text}</div></li>`;
      }
      if (style === "ticks") {
        return `<li><span class="tick" aria-hidden="true"></span><div>${head}${text}</div></li>`;
      }
      return `<li>${head}${text}</li>`;
    })
    .join("");
  const tag = steps ? "ol" : "ul";
  return `<${tag} class="items ${style}${steps ? " timeline" : ""}${icons ? " with-ico" : ""}">${entries}</${tag}>`;
}

/**
 * The service area as a route diagram. docs/05 4.3, sprint kk.
 *
 * The confirmed town list, in the order it is stored, drawn as stops on one
 * line: a schematic, like a bus route, never a map. There is no map provider
 * (INV-30), no pin, no centre and no distance, because a drawn centre reads as
 * the business's premises and a service area business may not have one it
 * shows. Every town is real text, so the list reads the same to a screen
 * reader as it did as bullets. Fewer than two towns is not a route, and draws
 * nothing.
 */
function routeDiagram(ctx: Ctx): string {
  const towns = ctx.facts.serviceArea.filter((s) => s.trim().length > 0);
  if (towns.length < 2) return "";
  return `<ol class="route">${towns.map((town) => `<li><span class="stop" aria-hidden="true"></span><span class="town">${esc(town)}</span></li>`).join("")}</ol>`;
}

function bulletList(section: Section): string {
  if (section.bullets.length === 0) return "";
  return `<ul class="plain">${section.bullets.map((b) => `<li>${esc(holdClock(b))}</li>`).join("")}</ul>`;
}

/**
 * The reviews section, from the proof feed alone.
 *
 * Section.reviews (WRITE-authored review text) is gone from the schema under
 * the 10l ruling: a model may never author review content for a real
 * business, because a generated sentence attributed to a real customer is
 * copy nobody wrote. This reads only `proof.reviews`. The pipeline decides
 * which provenance may reach which surface (INV-22); the renderer draws
 * whatever the feed carries and never filters by surface itself.
 *
 * A real prospect's preview carries no review data at all on day one, and a
 * bare heading over nothing on the page reads as broken rather than pending,
 * which is the exact defect the empty photo slot exists to prevent. So the
 * empty case is not silent: in preview it draws one plate addressed to the
 * owner, in the same voice as the photo asks, naming what fills the slot.
 * Unlike a gallery item, there is no real job to frame around zero reviews,
 * so this is a plate, not empty cards. Published copy never carries it: that
 * text is an instruction to the owner, not something their customers read.
 */
function reviewsEmptyPlate(): string {
  return `<div class="review-empty">
    <span class="review-empty-dot" aria-hidden="true"></span>
    <p><strong>Nothing here yet.</strong> Connect your Google Business Profile, or send us a few reviews in writing, and they will render here, labeled honestly by where they came from.</p>
  </div>`;
}

/**
 * The empty reviews plate on a sample (SG1 flag, issue #43): the same dashed
 * plate, no star, addressed to a prospect looking at a made-up business
 * rather than to an owner. Issue #72: no "coming soon" and no promise of a
 * Google review feed (SG7: no Coming feature shown as working); it says only
 * what the renderer does today, which is show a real site's reviews here with
 * their provenance label. Drawn from the flag, so a real preview keeps its own plate.
 */
export const SAMPLE_REVIEWS_LEAD = "Reviews go here.";
export const SAMPLE_REVIEWS_TEXT =
  "This business is made up, so it has no reviews. On a real business's site, its reviews show here, each labeled by where it came from.";

function sampleReviewsPlate(): string {
  return `<div class="review-empty">
    <span class="review-empty-dot" aria-hidden="true"></span>
    <p><strong>${esc(SAMPLE_REVIEWS_LEAD)}</strong> ${esc(SAMPLE_REVIEWS_TEXT)}</p>
  </div>`;
}

/** A town in the footer: linked when this site has its page. */
function townLink(town: string, pages: readonly SitePage[], active: string): string {
  const path = townPagePath(town);
  if (!path || !pages.some((p) => p.path === path)) return esc(town);
  return `<a href="${esc(path)}"${path === active ? ' aria-current="page"' : ""}>${esc(town)}</a>`;
}

/**
 * Issue #763: a published page with no review to show leaves the whole reviews
 * section out, not a heading over nothing. It draws when the feed has a review,
 * when a town page has its town's (#487), and in preview or on a sample, which
 * draw the plate.
 */
function withoutEmptyReviews(page: SitePage, input: RenderInput, facts: BusinessFacts): SitePage {
  if (input.previewBanner === true || facts.sample === true) return page;
  if ((input.proof?.reviews.length ?? 0) > 0 || townReviewFor(facts, page.path)) return page;
  return { ...page, sections: page.sections.filter((s) => s.kind !== "reviews") };
}

function reviewsBlock(ctx: Ctx): string {
  const { proof } = ctx;
  // Issue #487: a town page shows its own town's review, labelled as supplied by the business.
  const town = townReviewFor(ctx.facts, ctx.path);
  if (town) {
    return `<div class="reviews">
    <figure class="review">
      ${stars(town.rating)}
      <blockquote>${esc(town.body)}</blockquote>
      <figcaption>
        <strong>${esc(town.author)}</strong>
        <span>Shared by ${esc(ctx.facts.displayName)}</span>
      </figcaption>
    </figure>
  </div>`;
  }
  const list = proof?.reviews ?? [];
  if (list.length === 0) {
    if (ctx.facts.sample === true) return sampleReviewsPlate();
    return ctx.preview ? reviewsEmptyPlate() : "";
  }
  const attribution = reviewAttribution(proof);
  /* The link belongs under Google's own reviews, and the displayed list decides
     that, not the feed. Under text we wrote, "Read them on Google" invites the
     reader to go and check something that is not there. */
  const link =
    proof?.profileUrl && list.some((r) => r.provenance === "gbp_live")
      ? `<a href="${esc(proof.profileUrl)}">Read them on Google</a>`
      : "";
  const line =
    attribution && proof?.averageRating
      ? `${stars(proof.averageRating)} <strong>${proof.averageRating.toFixed(1)}</strong> ${attribution.summary}${link ? `. ${link}` : ""}`
      : link;
  const summary = line ? `<p class="rev-summary">${line}</p>` : "";
  return `${summary}<div class="reviews">
    ${list
      .map(
        (r) => `<figure class="review">
      ${stars(r.rating)}
      <blockquote>${esc(r.body)}</blockquote>
      <figcaption>
        <strong>${esc(r.author)}</strong>
        <span>${[r.provenance === "gbp_live" ? GBP_REVIEW_SOURCE : undefined, r.town, r.jobType, r.date].filter((v): v is string => Boolean(v)).map(esc).join(" &middot; ")}</span>
      </figcaption>
      ${r.ownerResponse ? `<div class="owner-reply"><strong>Our reply</strong><p>${esc(r.ownerResponse)}</p></div>` : ""}
    </figure>`,
      )
      .join("")}
  </div>`;
}

/**
 * Before and after.
 *
 * This was eight empty grey rectangles, and looked at on a phone it read as a
 * page whose images had failed to load, which is the worst possible first
 * impression to send to a stranger. It is now one framed plate per job, split
 * down the middle with a register mark in each corner, filled with the theme's
 * own texture and labelled. The jobs are real: caption, town and date all come
 * from confirmed facts. Only the photograph is missing, and the line under the
 * grid says so in the owner's words rather than leaving them to guess.
 */
function galleryBlock(ctx: Ctx, section: Section): string {
  /* Only jobs on the confirmed record reach a card, and a card prints the
     record's own caption, town and date (INV-9). A gallery entry the plan
     carries that the record does not is dropped here, not drawn. */
  const same = (a: string, b: string) => a.trim().toLowerCase().replace(/\s+/g, " ") === b.trim().toLowerCase().replace(/\s+/g, " ");
  const jobs = section.gallery
    .map((g) => ctx.facts.gallery.find((f) => same(f.caption, g.caption) && same(f.town, g.town)))
    .filter((g): g is NonNullable<typeof g> => Boolean(g));
  /* ADR-0019 decision 7. A filled pair takes the first job, in pack order,
     and that job's card does not render: its caption, town and date describe
     a confirmed job the photographs may not show, and a card beside the pair
     would read as its caption. Half a pair never renders. */
  const pair = section.gallery.length > 0 || section === ctx.pairPlace ? ctx.photos?.pair() : undefined;
  /* The owner's approved pair draws whether or not a confirmed job matched:
     it was asked for as a before and an after, not as any job. */
  if (jobs.length === 0 && !pair) return "";
  const cards = pair ? jobs.slice(1) : jobs;
  const sizes = "(min-width:1140px) 275px, (min-width:760px) 25vw, 50vw";
  const before = slotAsk(ctx, ["job_before"]);
  const after = slotAsk(ctx, ["job_after"]);
  /* No placeholder pile-up (sprint kk, docs/05 7): with no pair there is one
     plate at most, never a row of empty frames, and only in a preview, where
     it is addressed to the owner and says which two photographs fill it. A
     published page with no photographs shows the jobs as text and nothing
     that looks like an image that failed to load. */
  const plate = pair
    ? `<figure class="job filled">
      <div class="pair">
        <div class="shot before photo">${ownerPicture(pair.before, sizes, false)}<span class="shot-tag">Before</span></div>
        <div class="shot after photo">${ownerPicture(pair.after, sizes, false)}<span class="shot-tag">After</span></div>
      </div>
    </figure>`
    : before && after
      ? `<figure class="job waiting">
      <div class="pair">
        <div class="shot before"><span class="shot-tag">Before</span></div>
        <div class="shot after"><span class="shot-tag">After</span></div>
      </div>
      <figcaption class="slot-note"><span class="slot-dot" aria-hidden="true"></span>This frame is waiting on your photos: ${esc(before.toLowerCase())}, and ${esc(after.toLowerCase())}.</figcaption>
    </figure>`
      : "";
  const list =
    cards.length > 0
      ? `<ul class="jobs">${cards
          .map(
            (g) => `<li class="jobcard"><span class="jc-town">${esc(g.town)}</span><strong>${esc(g.caption)}</strong>${g.date ? `<span class="jc-date">${esc(g.date)}</span>` : ""}</li>`,
          )
          .join("")}</ul>`
      : "";
  return `<div class="gallery${plate ? " has-plate" : ""}">${plate}${list}</div>`;
}

/**
 * Words that promise a photograph: a band that draws none must not say them.
 * "Look at it" or "see the job" can mean the house, so they are not here; a
 * line has to name a photo, a picture, an image or a before and after.
 */
const PHOTO_TALK = /\b(photos?|photograph(?:s|ed|y)?|pictures?|pics?|images?|snapshots?|before[\s-]+(?:and|&)[\s-]+after|before\s*\/\s*after)\b/i;

/** Exported for the test that pins it. True when the text talks about photos. */
export function talksAboutPhotos(text: string | undefined): boolean {
  return text !== undefined && PHOTO_TALK.test(text);
}

/**
 * The gallery band's heading, eyebrow, lead and takeaways for a published page
 * that draws no pair (issue #66, the read-only review of 2026-11-15). The live
 * cr-test-roofing plan led its job cards with "This is a real job in East
 * Lansing. Look at the before and after photos of the roof." over a page with
 * no photographs. Each sentence of the lead, and each takeaway, that talks
 * about photos is dropped and the rest kept; a heading that does is replaced
 * by a plain one, and such an eyebrow is dropped. With nothing under the band
 * (`hasBody` false) the lead goes too, since a job it names is not shown.
 * Nothing is added that the plan did not say, apart from the plain heading.
 */
function photoNeutralHead(section: Section, hasBody: boolean): Section {
  const sentences = (section.body ?? "").split(/(?<=[.!?])\s+/).filter((x) => x.trim() !== "" && !talksAboutPhotos(x));
  const body = hasBody && sentences.length > 0 ? sentences.join(" ") : undefined;
  return {
    ...section,
    heading: talksAboutPhotos(section.heading) ? "Recent jobs" : section.heading,
    eyebrow: talksAboutPhotos(section.eyebrow) ? undefined : section.eyebrow,
    body,
    takeaways: section.takeaways.filter((x) => !talksAboutPhotos(x)),
  };
}

function pricingBlock(section: Section): string {
  if (section.prices.length === 0) return "";
  const rows = section.prices
    .map(
      (p) => `<tr>
      <th scope="row"><span class="p-label">${esc(p.label)}</span>${p.includes ? `<span class="p-includes">${esc(holdClock(p.includes))}</span>` : ""}</th>
      <td class="p-range">${money(p.low)} to ${money(p.high)}${p.unit ? ` <span>${esc(p.unit)}</span>` : ""}</td>
    </tr>`,
    )
    .join("");
  const drivers =
    section.priceDrivers.length > 0
      ? `<div class="drivers"><h3>What moves the number</h3><ul class="plain">${section.priceDrivers
          .map((d) => `<li>${esc(holdClock(d))}</li>`)
          .join("")}</ul></div>`
      : "";
  return `<div class="pricing"><table class="prices"><tbody>${rows}</tbody></table>${drivers}</div>`;
}

function peopleBlock(section: Section): string {
  if (section.people.length === 0) return "";
  return `<div class="people">
    ${section.people
      .map(
        (p) => `<figure class="person">
      <div class="avatar" aria-hidden="true">${esc(p.name.slice(0, 1))}</div>
      <figcaption>
        <strong>${esc(p.name)}</strong>
        ${p.role ? `<span>${esc(p.role)}</span>` : ""}
        ${p.credential ? `<span class="cred">${esc(p.credential)}</span>` : ""}
        ${p.years ? `<span>${p.years} years</span>` : ""}
      </figcaption>
      ${p.bio ? `<p>${esc(p.bio)}</p>` : ""}
    </figure>`,
      )
      .join("")}
  </div>`;
}

/**
 * Key takeaways.
 *
 * Renders the page's answer for the reader who will not scroll, and it is the
 * shape a model quotes when it summarizes the page. Placed high, repeated
 * nowhere: one per page.
 */
function takeawaysBlock(section: Section): string {
  if (section.takeaways.length === 0) return "";
  return `<aside class="takeaways" aria-label="Key points">
    <ul>${section.takeaways.map((t) => `<li>${esc(holdClock(t))}</li>`).join("")}</ul>
  </aside>`;
}

/**
 * The named process.
 *
 * A name that appears once is a slogan. The QA gate requires it on the home page
 * and on every service page, which is the defect this component prevents.
 *
 * It sits under the band's lead paragraph, not above it (Brendan's ruling
 * 2026-09-26, audit item 10). The lead introduces the method in a sentence;
 * above it, the badge named the thing before the page had said what it was,
 * and read as a second heading. Under it, the badge labels the steps it sits on.
 */
function methodologyBadge(facts: BusinessFacts): string {
  const m = facts.methodology;
  if (!m) return "";
  return `<p class="methodname"><strong>${esc(m.name)}</strong>${m.promise ? `<span>${esc(holdClock(m.promise))}</span>` : ""}</p>`;
}

/**
 * The team photo: one wide photograph over the people grid. The heading above
 * it already says whose team this is, so it carries no caption of its own.
 */
function crewShot(ctx: Ctx, section: Section): string {
  const photo = ctx.photos?.team(section.kind);
  if (!photo) return "";
  return `<figure class="ownershot crewshot">${ownerPicture(photo, "(min-width:1140px) 1100px, calc(100vw - 40px)", false)}</figure>`;
}

/** The place photo: the door or the room, beside the address that finds it. */
function placeShot(ctx: Ctx, section: Section): string {
  const photo = ctx.photos?.place(section.kind);
  if (!photo) return "";
  return `<figure class="ownershot placeshot">${ownerPicture(photo, "(min-width:1140px) 540px, (min-width:760px) 46vw, calc(100vw - 40px)", false)}</figure>`;
}

/**
 * Issue #314: where the record states when the phone is answered
 * (`responsePromise`), that window is printed beside the hours, and the hours
 * table is captioned "Shop hours". Without it, a contact section headed
 * "Phone and hours" showed only the shop clock, which read as the phone hours
 * on Tessaloma (answered 6 a.m. to 10 p.m.) and Halvernook (7 a.m. to 9 p.m.).
 * A record with no promise keeps the bare table: its hours are the only clock.
 */
function contactBlock(facts: BusinessFacts, place = ""): string {
  const addr = facts.street
    ? `<address>${esc(facts.street)}<br>${esc(facts.city ?? "")}, ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}</address>`
    : "";
  const phone = facts.phone
    ? `<p class="big-phone"><a href="${telHref(facts.phone)}">${esc(facts.phone)}</a></p>`
    : "";
  const promise = facts.responsePromise?.trim();
  const answer = promise ? `<p class="answer-window">${esc(holdClock(promise))}</p>` : "";
  const hours = facts.hours
    ? `<table class="hours">${promise ? "<caption>Shop hours</caption>" : ""}<tbody>${hoursInWeekOrder(facts.hours)
        .map(([d, v]) => `<tr><th scope="row">${esc(DAY_LABEL[d.toLowerCase()] ?? d)}</th><td>${esc(formatHours(v))}</td></tr>`)
        .join("")}</tbody></table>`
    : "";
  return `<div class="contact-grid"><div>${phone}${addr}${place}</div><div>${answer}${hours}</div></div>`;
}

/**
 * Issue #196: the direction's work or town photo, drawn beside the band's
 * list where the direction names the band and an approved photo of the kind
 * exists. Once per page, through `OwnerPhotoPage`, so the crew photo the hero
 * took on a page with no hero photo of its own is not drawn twice. Nothing
 * is written on or under it; the band's own heading names what it sits beside.
 */
function featureShot(ctx: Ctx, section: Section): string {
  const d = ctx.direction;
  if (!d || !ctx.photos) return "";
  const pos = d.work.in.includes(section.kind) ? { cls: "workshot", kinds: d.work.kinds } : d.town.in.includes(section.kind) ? { cls: "townshot", kinds: d.town.kinds } : null;
  if (!pos) return "";
  const photo = ctx.photos.feature(pos.kinds);
  if (!photo) return "";
  return `<figure class="ownershot ${pos.cls}">${ownerPicture(photo, "(min-width:1040px) 460px, calc(100vw - 40px)", false)}</figure>`;
}

/**
 * Issue #196: the price board on the home page's services band, from the
 * record's own `priceRanges` and `priceDrivers` (INV-9: the figures and the
 * drivers verbatim, through the same `pricingBlock` the pricing band uses).
 * Drawn only on a direction, only on the home page, and only where the home
 * page carries no pricing band of its own, so a pack that already prices
 * the home page is not priced twice. "Prices" is the board's fixed label,
 * like "What moves the number" under it.
 */
function priceBoard(ctx: Ctx, section: Section): string {
  const d = ctx.direction;
  if (!d?.board || ctx.path !== "/" || section.kind !== "services" || ctx.pageHasPricing) return "";
  const { priceRanges, priceDrivers } = ctx.facts;
  if (priceRanges.length === 0) return "";
  const dark = d.hero === "promise";
  return `<div class="priceboard${dark ? " dark" : ""}"><h3>Prices</h3>${pricingBlock({ ...section, prices: priceRanges, priceDrivers })}</div>`;
}

/**
 * Band tone, which is what gives a scroll a pulse.
 *
 * Alternating two surfaces one and a half stops apart meant a nine section home
 * page had two changes of value in eighteen thousand pixels: the accent trust
 * bar and the accent close. Looked at on a phone, every screen was the same
 * screen. One band per page now flips onto `ink`, and the reviews band is the
 * one that takes it, because its content is already cards on `surface`, so the
 * flip costs nothing in contrast and lands on the section a prospect is most
 * likely to stop at. Pages with fewer than four bands stay flat: a thin site
 * with one dark band looks striped, not paced.
 *
 * Which band takes the flip is the `rhythm` axis, ADR-0010. The rule is
 * unchanged, one band per page; the position is derived from the tenant's slug,
 * so two roofers on the same theme do not have their dark band in the same place
 * in the scroll. The thin-page exemption holds under every option.
 */
export function toneFor(sections: Section[], rhythm: Presentation["rhythm"]): (kind: string) => boolean {
  const bands = sections.filter((s) => s.kind !== "hero" && s.kind !== "trust_bar");
  if (bands.length < 4) return () => false;
  let target: string | undefined;
  if (rhythm.anchor === "opening") {
    target = bands[0]?.kind;
  } else if (rhythm.anchor === "closing") {
    /* The closing band is the accent call to action, which is already a change
       of value, so the flip goes on the band before it. Two full bleed colour
       bands in a row is a stripe, not a close. */
    const beforeCta = bands.filter((s) => s.kind !== "cta");
    target = beforeCta[beforeCta.length - 1]?.kind;
  } else {
    target = ["reviews", "process", "proof", "team"].find((k) => bands.some((s) => s.kind === k));
  }
  /* Light and dark, not one dark band (sprint kk, docs/05 4.1). The anchor
     band flips, and so does every third band from it in both directions, so a
     long page reads light, tint, dark, light, tint, dark and no two dark bands
     are ever closer than two bands apart. The close is accent and never flips. */
  const anchor = bands.findIndex((s) => s.kind === target);
  if (anchor < 0) return () => false;
  const dark = new Set<string>(
    bands.filter((s, i) => s.kind !== "cta" && (((i - anchor) % 3) + 3) % 3 === 0).map((s) => s.kind),
  );
  return (kind: string) => dark.has(kind);
}

/**
 * The band kinds that set their heading beside their content from 1040px
 * rather than above it (sprint kk, docs/05 4.1, "use the width"). These are
 * the bands whose content is a list or a paragraph and sat in the left 60
 * percent of a 1280 screen with nothing beside it. Grids that already use the
 * width (reviews, prices, people, the gallery, the timeline, the route, the
 * contact block) keep their heading above.
 */
const SIDE_HEAD = new Set<string>([
  "services",
  "faq",
  "financing",
  "warranty",
  "availability",
  "about",
  "summary",
  "insurance",
  "diagnostic_policy",
  "specialties",
  "brands",
  "cta",
]);

/**
 * Issue #626: a band heading drawn as the page's h1 looks like any other band
 * heading. Sent only to pages without a hero, so every other page is unchanged.
 */
function bandH1Css(t: Theme): string {
  const numbered =
    t.shape.rule === "index"
      ? `
.band h1.h2::before{counter-increment:band;content:counter(band,decimal-leading-zero);display:block;font-family:${t.font.body};font-size:12px;font-weight:700;letter-spacing:.16em;color:var(--accent);margin-bottom:11px}
.band.final h1.h2::before,.band.invert h1.h2::before{color:var(--accent-ink)}
.band.invert h1.h2::before{color:var(--surface)}`
      : "";
  return `
h1.h2{font-size:var(--f-h2);line-height:${TYPE.h2.lh};letter-spacing:${TYPE.h2.ls}}
.band.invert h1.h2{color:var(--surface)}${numbered}`;
}

function band(
  ctx: Ctx,
  section: Section,
  index: number,
  inverted: boolean,
  phase: 0 | 1,
  pageHeading = false,
): string {
  const { t, facts } = ctx;
  /* The closing band is accent, never a tinted band, so it never takes `alt`.
     It used to take it on odd parity, which is invisible in four themes and in
     foundry gave the close the lifted plate's rounded corners on some pages and
     square ones on others. */
  const isCta = section.kind === "cta";
  const tone = inverted ? " invert" : !isCta && index % 2 === phase ? " alt" : "";
  const rule = t.shape.rule === "accent-bar" ? '<span class="bar" aria-hidden="true"></span>' : "";
  const method = section.kind === "process" ? methodologyBadge(facts) : "";

  let inner = "";
  let mark = "";
  switch (section.kind) {
    case "summary":
      inner = "";
      break;
    case "reviews":
      inner = reviewsBlock(ctx);
      break;
    case "gallery":
      inner = galleryBlock(ctx, section);
      break;
    case "pricing":
    case "fees":
      inner = pricingBlock(section) + itemList(ctx, section);
      break;
    case "team":
    case "bios":
      inner = crewShot(ctx, section) + peopleBlock(section);
      break;
    case "contact":
    case "showroom":
    case "office":
      inner = contactBlock(facts, placeShot(ctx, section)) + itemList(ctx, section);
      break;
    case "service_area": {
      /* The route carries the town names. Bullets that only repeat towns
         already on it are dropped; any other bullet stays. */
      const route = routeDiagram(ctx);
      const towns = new Set(facts.serviceArea.map((s) => s.trim().toLowerCase()));
      const rest = route ? section.bullets.filter((b) => !towns.has(b.trim().toLowerCase())) : section.bullets;
      inner = route + itemList(ctx, section) + bulletList({ ...section, bullets: rest });
      break;
    }
    default:
      inner = itemList(ctx, section) + bulletList(section);
      /* A services band with no items is the four fact business: one
         service, named in the heading. It carries that service's icon as
         its mark, so the band is not a heading over nothing. */
      if (ICON_KINDS.has(section.kind) && section.items.length === 0 && facts.services.length > 0) {
        mark = iconSvg(iconFor(ctx.industry.id, facts.services[0]!.name), "ico band-mark");
      }
  }

  /* Issue #66 (the read-only review of 2026-11-15): a published gallery band
     that draws no before and after pair does not talk about photos. The
     preview keeps the plan's words, under the frame that asks for them. */
  const head = section.kind === "gallery" && !ctx.preview && !inner.includes('class="job filled"') ? photoNeutralHead(section, inner !== "") : section;
  const body = head.body ? `<p class="band-lead">${esc(holdClock(head.body))}</p>` : "";
  const takeaways = takeawaysBlock(head);

  /* Issue #196: a direction's work or town photo beside the list, and its
     price board from the record, on the bands the direction names. */
  const shot = featureShot(ctx, section);
  const drawnTail = `${shot}${inner}${priceBoard(ctx, section)}${actionsHtml(ctx, closeActions(ctx, section))}${leadFormAt(ctx, section)}`;
  /* Issue #813: under a band heading that is the page's h1 (#626), the item
     headings are level 2, so the outline skips no level. The element stays an
     h3 because every theme and direction styles it by that name. Text is
     escaped, so a literal `<h3>` here is always the renderer's own. */
  const tail = pageHeading ? drawnTail.replaceAll("<h3>", '<h3 aria-level="2">') : drawnTail;
  const side = SIDE_HEAD.has(section.kind) && tail.trim() && !shot ? " side" : "";
  /* Grain on the grounds that carry the most colour, docs/05 5.5. */
  const grained = inverted || isCta ? grain(ctx) : "";
  return `<section id="${section.kind}" class="band k-${section.kind}${tone}${isCta ? " final" : ""}${side}${shot ? " has-shot" : ""}">${grained}
    <div class="wrap">
      <div class="band-head">
      ${rule}${eyebrow(t, head.eyebrow)}${mark}
      ${pageHeading ? `<h1 class="h2">${esc(head.heading)}</h1>` : `<h2>${esc(head.heading)}</h2>`}
      ${body}
      ${method}
      ${takeaways}
      </div>${tail.trim() ? `
      <div class="band-body">${tail}</div>` : ""}
    </div>
  </section>`;
}

/**
 * The owner block. The claim path entrance, and the one block on a generated
 * page allowed to speak in CustomerReady's own voice rather than the tenant's.
 *
 * It closes the envelope the preview notice opens at the top of the page:
 * both read on `ink`, both are us talking, not the business, and both use the
 * theme's own tokens (`ink`, `surface`, `inverse`, `accent`) rather than a
 * fixed palette of their own, so the block never clashes with whichever of
 * the five themes it lands in. `docs/copy-funnel-spec.md` section 1 is
 * verbatim here; nobody paraphrases it.
 *
 * It draws the accessible "surface on ink" button that `.band.invert` and
 * `.band.final` already use, so its contrast is the same pair
 * `themes.test.ts` already holds every theme to at 4.5:1, not a new one.
 *
 * Preview-only and home-page-only, enforced by the caller (`renderSite`): a
 * customer reading their own live site, or an interior page of a preview,
 * never sees this. It is not a `Section`: the model does not write it, it
 * never reaches `runQaGate`'s word budget or reading grade, because those are
 * computed from `SitePage.sections` alone, and it has no path onto a publish
 * render.
 *
 * Re-cut 2026-09-23 to spec section 1's current words: it opens on ownership
 * instead of on the preview, carries the registrant line (ADR-0013: the
 * customer is the registrant, so the retired safe-now fallback must not come
 * back), and adds the no-call sentence. 86 words, up from 78. The word
 * budget question is still pipeline-engineer's to settle, and the answer
 * this block assumes is the one stated above: the gate reads
 * `SitePage.sections`, and this block is not one, so it is excluded by
 * construction rather than by an exception anyone has to remember.
 *
 * INV-29 S7, compliance ruling 2026-09-25: the second line was "So does the
 * site and everything on it.", and "everything on it" includes any stock
 * photo on the page. The approved line claims the domain, the site, the
 * writing and "every photo you send us", word for word, and nothing wider.
 * About 94 words now. The only photo claim any surface makes is that one
 * phrase (copy-funnel-spec, the photo rule).
 *
 * INV-28 ruling 2026-09-27 (sprint gg) item 8: the ownership line's domain
 * clause is the conditional `DOMAIN_IF_WE_REGISTER`, because the tier ladder
 * labels "your own domain" Coming and this block may not state it as present.
 *
 * The site sentence runs alone here, which INV-26 allows and INV-26 rule 3
 * requires to be this one of the pair: `EXPORT_PROFILE` never runs alone,
 * because the seven-day number without the site sentence beside it reads as
 * the whole export policy. No time window is attached to the site sentence.
 * It is `OFFER_EXPORT_SITE`, the offer-surface switch above (INV-26
 * amendment, sprint gg), never a choice made here.
 */
function ownerBlock(facts: BusinessFacts, slug: string, controlUrl: string): string {
  const claimHref = `${controlUrl}/claim/${encodeURIComponent(slug)}`;
  return `<aside class="ownerblock" aria-label="A note from CustomerReady">
    <div class="wrap">
      <p class="ob-eyebrow">CustomerReady</p>
      <h2>This is yours the day you say yes.</h2>
      <p class="ob-own">${esc(DOMAIN_IF_WE_REGISTER)} The site and the writing are yours too, and every photo you send us stays yours.</p>
      <p>We built this from what is public about ${esc(facts.displayName)}. No one else has this link, and no one here is going to call you.</p>
      <p>Plans start at $149/mo. Month to month. Cancel from your account, no notice period.</p>
      <p>${esc(OFFER_EXPORT_SITE)}</p>
      <p class="ob-disclosure">${esc(DISCLOSURE_GBP)}</p>
      <div class="actions"><a class="btn solid" href="${esc(claimHref)}"><span>Claim This Site</span></a></div>
      <p class="ob-report"><a href="${esc(claimHref)}#report">Something wrong above? Tell us before you claim it.</a></p>
    </div>
  </aside>`;
}

/**
 * The stock atmosphere band. ADR-0020 decisions 1, 2 and 5; INV-29 bounds 4
 * and 6; docs/05-design-system.md section 12.
 *
 * A full-bleed photograph between two sections, with no text on it and no
 * words under it. The visible "Photo by {photographer} on Pexels" line that
 * used to sit under it was retired 2026-09-26 by the INV-29 bound 6 amendment
 * (docs/03, Brendan in writing): the Pexels Terms ask for no credit, and the
 * duties it stood beside stay elsewhere, in the author and source embedded in
 * every variant (S8), the row provenance, and the export credits file (P2).
 * Do not add a credit back here without a compliance ruling that asks for
 * one. Lazy, async decode, width and height set, never eager
 * and never `fetchpriority`: `resolveStockBand` keeps it out of the first three
 * sections, so it is never the LCP element and never in the first viewport.
 *
 * Centre cover crop, about 2.4:1 on a phone and 4:1 at desktop widths, from a
 * landscape source of at least 2400 px, so the 1920 variant is never upscaled.
 * The URLs are root-relative paths on our own origin, already checked by
 * `stockImageProblem`, and escaped here anyway.
 */
function atmosphereBand(band: ResolvedStockBand): string {
  const { image, position } = band;
  const srcset = (set: StockImage["variants"]["webp"]) =>
    `${esc(set[640])} 640w, ${esc(set[1280])} 1280w, ${esc(set[1920])} 1920w`;
  return `<figure class="atmos" data-stock-position="${esc(position.id)}">
  <picture>
    <source type="image/avif" srcset="${srcset(image.variants.avif)}" sizes="100vw">
    <source type="image/webp" srcset="${srcset(image.variants.webp)}" sizes="100vw">
    <img src="${esc(image.variants.webp[1280])}" width="${Math.round(image.width)}" height="${Math.round(image.height)}" alt="${esc(image.alt)}" loading="lazy" decoding="async">
  </picture>
</figure>`;
}

/**
 * The band's rules, emitted only on a page that draws one, so a page without
 * a band is byte for byte what it was before stock existed.
 *
 * No colour pair: nothing is set on or under the photograph, so
 * `checkPresentation` carries no row for the band since the credit line was
 * retired. The one per theme move left is heritage's double rule, which is a
 * frame on the band, not text.
 */
function atmosphereCss(t: Theme): string {
  const frame =
    t.shape.signature === "crest"
      ? `.atmos{border-bottom:3px double var(--line)}
.atmos picture{border-top:3px double var(--line)}`
      : "";
  return `
/* The stock atmosphere band. A photograph and nothing else: no text on it and
   no line under it. */
.atmos{margin:0;background:var(--surface);border-bottom:1px solid var(--line)}
.atmos picture{display:block}
.atmos img{display:block;width:100%;height:auto;aspect-ratio:12/5;object-fit:cover;object-position:50% 50%;background:var(--surface-alt)}
${frame}
@media (min-width:760px){.atmos img{aspect-ratio:3/1}}
@media (min-width:1040px){.atmos img{aspect-ratio:4/1;max-height:480px}}
`;
}

/**
 * The owner photo rules, emitted only on a page that draws an owner photo, so
 * every other page is byte for byte what it was before owner photos existed.
 *
 * Each filled slot keeps the box its plate had and sets a fixed aspect on it,
 * and the photograph covers the box from the centre. The frame is the theme's:
 * radius, the notched corner, the motif's ring and the inverted hero's border
 * all land on the photo unchanged, because they are rules on the box, not on
 * the plate inside it. No colour pair is added: nothing is set on a photo.
 */
function ownerPhotoCss(): string {
  return `
/* Owner photos. The slot's own box, a fixed aspect, cover from the centre. */
.hero .visual.photo{display:block;padding:0;min-height:0;aspect-ratio:3/2;background:var(--surface-alt)}
.visual.photo picture,.ownershot picture{display:block;width:100%;height:100%}
.visual.photo img,.shot.photo img,.ownershot img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 50%}
.hero.card .visual.photo{aspect-ratio:2/1}
.shot.photo{padding:11px}
.shot.photo picture{position:absolute;inset:0}
.shot.photo::before,.shot.photo::after{display:none}
.shot.after.photo{border-left:1px solid var(--line)}
.ownershot{margin:var(--gap) 0 0;overflow:hidden;border-radius:var(--radius);background:var(--surface-alt);border:1px solid var(--line)}
.crewshot{aspect-ratio:3/2}
.crewshot+.people{margin-top:var(--gap)}
.placeshot{aspect-ratio:3/2;max-width:540px}
.band.invert .ownershot{border-color:transparent}
@media (min-width:760px){
  .hero.stacked .visual.photo{aspect-ratio:2/1}
  .hero.panel .visual.photo{aspect-ratio:16/9}
  /* Landscape in the split column too. ADR-0019's hero floor is 1.2 to 2.0
     wide, so a portrait box would throw away half of every hero photo; 5:4
     keeps at least 83 percent of the width of a 3:2 source. */
  .hero.split .visual.photo{aspect-ratio:5/4}
  .hero.card .visual.photo{aspect-ratio:5/2}
  .crewshot{aspect-ratio:2/1}
}
`;
}

/* -------------------------------------------------------------------------- */
/* Stylesheet                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * Whether a theme's heading face is a serif, read from the generic family that
 * closes its stack. Derived rather than declared, so a sixth theme cannot be
 * a serif and forget to say so. Today: harbor and heritage.
 */
export function headingIsSerif(t: Theme): boolean {
  return /(^|,)\s*serif\s*$/.test(t.font.heading);
}

/**
 * The stylesheet.
 *
 * One catalog, five themes. The markup is identical across themes and only the
 * class changes, so everything below is either shared craft or a branch on a
 * variant the theme declared in `src/lib/design/themes.ts`. Three rules govern
 * what is allowed in here: no JavaScript, one webfont family, and no colour
 * that has not been through the contrast test.
 *
 * It takes a resolved presentation rather than a theme. Everything that varies
 * per tenant arrives through that one argument, as option ids already looked up
 * in a version controlled set, so there is no path from this function to a value
 * nobody built.
 */
function stylesheet(p: Presentation): string {
  const t = p.theme;
  const d = DENSITY[t.layout.density];
  const c = presentationColor(p);
  const soft = t.shape.radius > 8;
  const sig = t.shape.signature;
  const depth = depthCss(t);
  const eh = p.motif.edgeHeight;
  const centered = t.layout.align === "center";

  /* The brand lockup. The first hundred pixels of the first phone viewport. */
  const brandCss = {
    stamp: `.bmark{background:var(--accent);color:var(--accent-ink);border-radius:0}
.bname{text-transform:uppercase;letter-spacing:.01em}`,
    /* The rule is drawn as a background, not a flex child: a flex container
       cannot ellipsis its own text, and the town was spilling past the header. */
    rule: `.bmark{background:none;color:var(--accent);box-shadow:inset 0 0 0 1px var(--line);border-radius:var(--radius)}
.bsub{padding-left:20px;background-image:linear-gradient(var(--accent),var(--accent));background-size:12px 1px;background-position:0 55%;background-repeat:no-repeat}`,
    plate: `.bmark{background:var(--accent);color:var(--accent-ink);border-radius:calc(var(--radius) - 3px);box-shadow:${depth.raised}}`,
    crest: `/* The header carries a small single keyline mark; the hero carries the
   full double ruled crest. Two crests one under the other is one crest too
   many, so they differ in scale and in ring. */
.bmark{width:30px;height:30px;font-size:13px;background:none;color:var(--accent);box-shadow:0 0 0 1px var(--accent);border-radius:0}
.bname{letter-spacing:.02em}`,
    tab: `.bmark{background:var(--accent);color:var(--accent-ink);border-radius:0}
.bmark::after{content:"";position:absolute;left:0;right:0;bottom:-3px;height:3px;background:var(--accent)}`,
    /* Issue #196. disc: marquee's round badge. gable: manor's square keyline
       with a roofline struck over the initials. split: bulletin's tile cut on
       the diagonal, heat and cool; the initials sit in accent-ink on both
       halves, accent and ink, both tested pairs. */
    disc: `.bmark{background:var(--accent);color:var(--accent-ink);border-radius:50%}
.bname{letter-spacing:-.01em}`,
    gable: `.bmark{background:none;color:var(--accent);box-shadow:inset 0 0 0 1.5px var(--ink);border-radius:0}
.bmark::before{content:"";position:absolute;top:6px;left:8px;right:8px;height:8px;border:1.5px solid var(--accent);border-bottom:0;transform:perspective(30px) rotateX(38deg)}
.bmark{padding-top:8px}
.bname{letter-spacing:.01em}
.bsub{letter-spacing:.2em}`,
    split: `.bmark{background:linear-gradient(135deg, var(--accent) 50%, var(--ink) 50%);color:var(--accent-ink);border-radius:10px}
.bname{text-transform:uppercase;line-height:.98}`,
  }[t.layout.brand];

  /* The proof plate. Same three facts in every theme, five ways of setting them.
     It is a grid rather than a wrapping row, because a wrapping row with rules
     between cells puts a stray rule at the start of every new line. Cells stack
     with horizontal rules on a phone and sit side by side with vertical rules
     once there is width. */
  const proofCss = {
    stencil: `.proofstrip{border:1px solid var(--line);border-left:var(--bw) solid var(--accent)}
.ps-item{padding:12px 16px}
.ps-item+.ps-item{border-top:1px solid var(--line)}`,
    keyline: `.proofstrip{border-top:1px solid var(--line)}
.ps-item{padding:13px 0}
.ps-item+.ps-item{border-top:1px solid var(--line)}`,
    /* Chips are sized by their content and grow to close the row, so a row
       never keeps a hole. A chip whose label would stack past two lines is
       marked by the markup: its label drops the 22ch cap, so it asks for its
       one line measure, and it goes after the chips that pair. On a phone that
       measure does not fit beside another chip, so it wraps onto a full row of
       its own; with desktop width it shares the row on one line, which is the
       same promise, no label stacked a word to a line. Order is visual only;
       the chips are independent facts with nothing focusable in them. */
    lift: `.proofstrip{display:flex;flex-wrap:wrap;gap:10px}
.ps-item{flex:1 1 auto;border:1px solid var(--line);border-radius:calc(var(--radius) + 4px);padding:11px 16px;box-shadow:${depth.plate};background:var(--surface)}
.band.alt .ps-item{background:var(--surface)}
.ps-l{max-width:22ch}
.ps-item[data-span="row"]{order:1}
.ps-item[data-span="row"] .ps-l{max-width:none}
@media (max-width:759px){.ps-item[data-span="row"]{flex-basis:100%}}`,
    crest: `.proofstrip{box-shadow:0 0 0 1px var(--line), 0 0 0 3px transparent, 0 0 0 4px var(--line)}
.ps-item{padding:12px 18px;text-align:center;align-items:center}
.ps-item+.ps-item{border-top:1px solid var(--line)}`,
    ticket: `.proofstrip{border-top:var(--bw) solid var(--ink)}
.ps-item{padding:10px 0}
.ps-item+.ps-item{border-top:1px dashed var(--line)}`,
    /* Issue #196. badge: pills, like lift's chips. roofline: a ruled sheet.
       coupon: a dashed ticket. */
    badge: `.proofstrip{display:flex;flex-wrap:wrap;gap:10px}
.ps-item{flex:1 1 auto;border:2px solid var(--line);border-radius:999px;padding:10px 18px;background:var(--surface)}
.ps-l{max-width:22ch}
.ps-item[data-span="row"]{order:1}
.ps-item[data-span="row"] .ps-l{max-width:none}
@media (max-width:759px){.ps-item[data-span="row"]{flex-basis:100%}}`,
    roofline: `.proofstrip{border-top:1px solid var(--line)}
.ps-item{padding:13px 0}
.ps-item+.ps-item{border-top:1px solid var(--line)}`,
    coupon: `.proofstrip{border:2px dashed var(--line);border-radius:var(--radius)}
.ps-item{padding:12px 16px}
.ps-item+.ps-item{border-top:2px dashed var(--line)}`,
  }[sig];

  /* The type plate in each signature. Same markup, five ways of lettering a
     sign; every pair is one checkPresentation already holds. */
  const plateCss = {
    /* Stencil: a hazard band across the top of the plate, the town on a
       reversed tag. */
    stencil: `.tplate::after{content:"";position:absolute;left:0;right:0;top:0;height:12px;background:repeating-linear-gradient(135deg, var(--accent-ink) 0 10px, transparent 10px 20px);opacity:.9}`,
    /* Keyline: a ruled sheet. The town sits under a hairline across the full
       measure, set like a dateline, with no chip. */
    keyline: `.tplate .tp-town{align-self:stretch;background:none;color:inherit;padding:12px 0 0;border-top:1px solid color-mix(in srgb, currentColor 55%, transparent);letter-spacing:.16em}`,
    /* Lift: a raised plate and a pill for the town. */
    lift: `.tplate .tp-town{border-radius:999px;padding:7px 14px}
.visual.tplate{box-shadow:var(--sh-raised)}`,
    /* Crest: a centred engraved card on the page surface, double keyline,
       the trade in the accent and the town between two short rules. The hero
       here is itself on the accent, so the plate is the reverse of it. */
    crest: `.hero .visual.tplate{align-items:center;text-align:center;background:var(--surface);color:var(--ink);box-shadow:inset 0 0 0 1px var(--accent), inset 0 0 0 6px var(--surface), inset 0 0 0 7px var(--accent)}
.tplate .tp-body{align-items:center}
.tplate .tp-word{color:var(--accent)}
.tplate .tp-town{display:flex;align-items:center;gap:10px;background:none;color:var(--ink);padding:0}
.tplate .tp-town::before,.tplate .tp-town::after{content:"";width:22px;height:1px;background:currentColor}
.hero .tplate .visual-note{align-self:center}`,
    /* Ticket: the plate is the strip under the notice, lettered in one line
       like a docket, the town in a dashed stub. */
    ticket: `.tplate .tp-body{flex-direction:row;align-items:baseline;flex-wrap:wrap;gap:8px 14px}
.tplate .tp-town{background:none;color:inherit;border:1px dashed color-mix(in srgb, currentColor 65%, transparent);padding:4px 8px}
.hero.card .visual.tplate{flex-wrap:wrap;justify-content:flex-start;align-content:flex-end}
/* The notice stays posted at the top of the lean hero and the strip under it
   takes the rest of the first screen, rather than a dark wall above the name. */
@media (max-width:759px){.hero.card.lean .visual{order:0;margin:14px 0 0}}
.hero.card .tp-word,.hero.card .tp-word.mid,.hero.card .tp-word.long{font-size:clamp(26px, 7vw, 40px);line-height:1}`,
    /* Issue #196. */
    badge: `.tplate .tp-town{border-radius:999px;padding:7px 14px}`,
    roofline: `.tplate .tp-town{align-self:stretch;background:none;color:inherit;padding:12px 0 0;border-top:1px solid color-mix(in srgb, currentColor 55%, transparent);letter-spacing:.16em}`,
    coupon: `.tplate .tp-town{background:none;color:inherit;border:2px dashed color-mix(in srgb, currentColor 65%, transparent);padding:5px 9px}`,
  }[sig];

  /* Sprint kk: the components that replace the placeholder pile-up and give
     the scroll its rhythm. docs/05 sections 4.1 to 4.3, 5.4, 5.5 and 7. */
  const round = sig === "lift" || sig === "keyline" || sig === "crest" || sig === "badge" || sig === "coupon";
  const cardJobs = t.layout.list === "cards";
  const kkCss = `
/* Trade icons (5.4). Accent on the page, surface on an inverted band, accent
   again on a card that sits on the inverted band. */
.ico{display:block;width:30px;height:30px;color:var(--accent);margin-bottom:12px;flex:0 0 auto}
.band-mark{width:52px;height:52px;margin-bottom:16px}
/* In a reference table the icon sits in the title's own line, left of it. */
.items.table .svc-ico{display:inline-block;vertical-align:-6px;width:26px;height:26px;margin:0 10px 0 0}
.band.invert .ico{color:var(--surface)}
.band.invert .items.cards .ico{color:var(--accent)}

/* Jobs as text (7). The record's caption, town and date, ruled or carded in
   the theme's own list language, never an empty frame. */
.gallery{display:grid;gap:var(--gap)}
.jobs{display:grid;grid-template-columns:1fr;${cardJobs ? "gap:12px" : "gap:0;border-top:1px solid var(--line)"}}
.jobcard{display:flex;flex-direction:column;gap:4px;${cardJobs ? "padding:18px 20px;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);box-shadow:var(--sh-plate)" : "padding:15px 0;border-bottom:1px solid var(--line)"}}
.band.alt .jobcard{${cardJobs ? "border-color:transparent" : ""}}
.jc-town{font-size:11px;line-height:1.3;letter-spacing:.12em;text-transform:uppercase;font-weight:700;color:var(--accent)}
.jobcard strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:var(--f-h3);line-height:1.22;letter-spacing:-.01em;color:var(--ink)}
.jc-date{font-size:14px;color:var(--ink-muted)}
.job.waiting .slot-note{margin-top:12px}
.band.invert .jobs,.band.invert .jobcard{border-color:color-mix(in srgb, var(--surface) 34%, transparent)}
.band.invert .jc-town,.band.invert .jobcard strong{color:var(--surface)}
.band.invert .jc-date{color:var(--inverse)}
${cardJobs ? `.band.invert .jobcard{background:var(--surface);border-color:transparent}
.band.invert .jobcard strong{color:var(--ink)}
.band.invert .jc-town{color:var(--accent)}
.band.invert .jc-date{color:var(--ink-muted)}` : ""}

/* The service area route (4.3). A schematic line of stops, never a map, no
   centre and no pin. */
.route{position:relative;display:grid;grid-template-columns:1fr;gap:0}
.route::before{content:"";position:absolute;left:7px;top:20px;bottom:20px;width:2px;background:var(--accent);transform-origin:top}
.route li{position:relative;display:flex;align-items:center;gap:16px;min-height:40px}
.stop{position:relative;flex:0 0 auto;width:16px;height:16px;background:var(--surface);border:3px solid var(--accent);border-radius:${round && sig !== "crest" ? "50%" : "0"}${sig === "crest" ? ";transform:rotate(45deg) scale(.86)" : ""}}
.band.alt .stop{background:var(--surface-alt)}
.route li:first-child .stop,.route li:last-child .stop{background:var(--accent)}
.town{font-weight:600;color:var(--ink);line-height:1.3}
.route+*{margin-top:var(--gap)}
.band.invert .route::before,.band.invert .route li::before{background:var(--surface)}
.band.invert .stop{background:var(--ink);border-color:var(--surface)}
.band.invert .route li:first-child .stop,.band.invert .route li:last-child .stop{background:var(--surface)}
.band.invert .town{color:var(--surface)}

/* Steps as a drawn timeline (4.2): numbered nodes on one rule, down the list
   on a phone and across it from 1040px. */
.items.timeline{gap:0}
.items.timeline li{position:relative;padding-bottom:calc(var(--gap) + 4px)}
.items.timeline li:last-child{padding-bottom:0}
.items.timeline .num{position:relative;z-index:1;flex:0 0 44px;width:44px;height:44px;min-width:44px;display:flex;align-items:center;justify-content:center;font-size:17px;line-height:1;letter-spacing:0;background:var(--accent);color:var(--accent-ink);border-radius:${round ? "50%" : "0"}}
.items.timeline li:not(:last-child)::before{content:"";position:absolute;left:21px;top:44px;bottom:0;width:2px;background:var(--accent);transform-origin:top}
.items.timeline li>div{padding-top:10px}
.band.invert .items.timeline .num{background:var(--surface);color:var(--ink)}
.band.invert .items.timeline li::before{background:var(--surface)}

@media (min-width:760px){
  .jobs{grid-template-columns:repeat(2,1fr);column-gap:var(--gap)}
  .items.timeline{grid-template-columns:1fr}
  .route{grid-template-columns:repeat(auto-fit,minmax(140px,1fr));row-gap:28px}
  .route::before{display:none}
  .route li{flex-direction:column;align-items:flex-start;gap:12px;min-height:0}
  .route li::before{content:"";position:absolute;left:0;right:0;top:7px;height:2px;background:var(--accent);transform-origin:left}
  .route li:first-child::before{left:8px}
  .route li:last-child::before{right:auto;width:8px}
}
@media (min-width:1040px){
  /* Use the width: the gallery sets its one plate beside the jobs, and a
     gallery with no plate runs its jobs four across. */
  .gallery.has-plate{grid-template-columns:minmax(0,5fr) minmax(0,6fr);align-items:start;column-gap:48px}
  .gallery:not(.has-plate) .jobs{grid-template-columns:repeat(4,1fr)}
  .items.timeline{grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);grid-template-columns:none;column-gap:var(--gap)}
  .items.timeline li{flex-direction:column;gap:16px;padding-bottom:0}
  .items.timeline li:not(:last-child)::before{left:52px;right:calc(-1 * var(--gap) + 8px);top:21px;bottom:auto;width:auto;height:2px;transform-origin:left}
  .items.timeline li>div{padding-top:0}
  /* The side head: heading and lead in a column of their own, the content
     beside them, on the band kinds that used to leave the right of a 1280
     screen empty. */
  .band.side>.wrap{display:grid;grid-template-columns:minmax(0,5fr) minmax(0,7fr);column-gap:72px;align-items:start}
  .band.side .band-body{margin-top:0}
  .band.side .items.cards,.band.side .items{grid-template-columns:repeat(2,1fr)}
  .band.side.k-faq .items,.band.side .items.table{grid-template-columns:1fr}
  .band.side .plain{grid-template-columns:repeat(2,1fr)}
  .band.final.side .band-body{align-self:center;justify-self:end}
  .band.final.side .actions{justify-content:flex-end}
}

/* Reveals, CSS only and only for a reader who has not asked for less
   motion. Scroll driven, so there is no script (the tenant CSP has
   script-src 'none'); where view timelines are not supported nothing moves
   and nothing is hidden. Transform only, never opacity: a half faded glyph
   would be a contrast failure for as long as it is half faded. */
@media screen and (prefers-reduced-motion:no-preference){
  @supports (animation-timeline:view()){
    .tail .items>li,.tail .review,.tail .jobcard,.tail .job,.tail .person,.tail .route li{animation:kk-rise linear both;animation-timeline:view();animation-range:entry 0% entry 70%}
    /* A pseudo-element's own view() timeline measured inactive in Chromium
       and held the rule at scale 0, so each line reads the view timeline its
       host names. */
    .tail .items.timeline li,.tail .route,.tail .route li{view-timeline-name:--kk-host}
    .tail .items.timeline li::before,.tail .route::before{animation:kk-draw-down linear both;animation-timeline:--kk-host;animation-range:entry 20% cover 45%}
    @keyframes kk-rise{from{translate:0 28px}}
    @keyframes kk-draw-down{from{scale:1 0}}
    @keyframes kk-draw-across{from{scale:0 1}}
  }
}
@media screen and (prefers-reduced-motion:no-preference) and (min-width:760px){
  @supports (animation-timeline:view()){
    .tail .route li::before{animation:kk-draw-across linear both;animation-timeline:--kk-host;animation-range:entry 20% cover 45%}
  }
}
@media screen and (prefers-reduced-motion:no-preference) and (min-width:1040px){
  @supports (animation-timeline:view()){
    .tail .items.timeline li::before{animation-name:kk-draw-across}
  }
}
`;

  const inRow = `.proofstrip{grid-auto-flow:column;grid-auto-columns:max-content;grid-template-columns:none;justify-content:start}`;
  /* Stencil is the one signature that draws a closed box around the plate, so
     it is the one that shows an empty right hand third when the plate is two
     cells rather than three. It sizes to its cells instead of to the measure;
     the other four either hug already, chip up, or draw a rule that is meant to
     span the measure. */
  const hugWide = `.proofstrip{width:max-content;max-width:100%}`;
  const proofWideCss = {
    stencil: `${inRow}
${hugWide}
.ps-item+.ps-item{border-top:0;border-left:1px solid var(--line)}`,
    keyline: `${inRow}
.ps-item{padding:14px 24px 4px 0}
.ps-item+.ps-item{border-top:0;border-left:1px solid var(--line);padding-left:24px}`,
    /* The chips already flow; forcing them into one row would squeeze them. */
    lift: ``,
    crest: `${inRow}
.ps-item+.ps-item{border-top:0;border-left:1px solid var(--line)}`,
    ticket: `${inRow}
.ps-item{padding:11px 20px 11px 0}
.ps-item+.ps-item{border-top:0;border-left:1px dashed var(--line);padding-left:20px}`,
    /* Issue #196. The pills already flow; the sheet and the ticket go to a row. */
    badge: ``,
    roofline: `${inRow}
.ps-item{padding:14px 24px 4px 0}
.ps-item+.ps-item{border-top:0;border-left:1px solid var(--line);padding-left:24px}`,
    coupon: `${inRow}
${hugWide}
.ps-item+.ps-item{border-top:0;border-left:2px dashed var(--line)}`,
  }[sig];

  return `
:root{
--surface:${c.surface};--surface-alt:${c.surfaceAlt};--ink:${c.ink};--ink-muted:${c.inkMuted};
--accent:${c.accent};--accent-ink:${c.accentInk};--line:${c.line};--inverse:${c.inverse};
--radius:${t.shape.radius}px;--bw:${t.shape.borderWidth}px;
--band-y:${d.band[0]}px;--gap:${d.gap}px;
--f-display:${fluid(TYPE.display.min, TYPE.display.max)};
--f-h2:${fluid(TYPE.h2.min, TYPE.h2.max)};
--f-h3:${fluid(TYPE.h3.min, TYPE.h3.max)};
--f-lead:${fluid(TYPE.lead.min, TYPE.lead.max)};
--f-body:${fluid(TYPE.body.min, TYPE.body.max)};
/* The signature: one texture, one edge, one depth language, per theme, composed
   by the tenant's motif option. */
--tex:${p.motif.texture};--tex-size:${p.motif.textureSize};
--edge:${p.motif.edge};--edge-h:${eh}px;
/* The call bar's own height, as a token, because two rules depend on it and a
   number typed twice is a number that drifts. 56px tap target, 2px top edge,
   8px of slack, plus the home indicator. */
--callbar-h:calc(66px + env(safe-area-inset-bottom,0px));
--sh-plate:${depth.plate};--sh-raised:${depth.raised};--sh-pressed:${depth.pressed};
--shadow:${depth.plate};
}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%;scroll-behavior:smooth}
/* No bottom padding: the call bar is sticky rather than fixed, so it occupies
   real space at the end of the content and nothing needs to be reserved for it. */
body{margin:0;background:var(--surface);color:var(--ink);font-family:${t.font.body};font-size:var(--f-body);line-height:${TYPE.body.lh}}
h1,h2,h3{font-family:${t.font.heading};font-weight:${t.font.headingWeight};text-transform:${t.font.headingTransform};margin:0}
h1{font-size:var(--f-display);line-height:${TYPE.display.lh};letter-spacing:${TYPE.display.ls}}
h2{font-size:var(--f-h2);line-height:${TYPE.h2.lh};letter-spacing:${TYPE.h2.ls}}
h3{font-size:var(--f-h3);line-height:${TYPE.h3.lh};letter-spacing:${TYPE.h3.ls};text-transform:none}
/* Headings balance their lines and prose avoids a one word last line. Both
   are progressive: where unsupported the text wraps as it always did, and
   balance never changes a heading's line count, so no height moves. */
h1,h2,h3{text-wrap:balance}
p{margin:0;color:var(--ink-muted);max-width:62ch;text-wrap:pretty}
a{color:inherit}
.wrap{max-width:1140px;margin:0 auto;padding:0 20px}
.skip{position:absolute;left:-9999px}
.skip:focus{left:12px;top:12px;z-index:20;background:var(--accent);color:var(--accent-ink);padding:12px 16px;border-radius:var(--radius)}
/* Focus is a component, not an afterthought. Three pixels, offset, and it
   changes colour on inverted ground so it never lands accent on accent. */
a:focus-visible,.btn:focus-visible{outline:3px solid var(--accent);outline-offset:3px}
.band.final a:focus-visible,.trustbar a:focus-visible,.callbar a:focus-visible{outline-color:var(--accent-ink)}
.band.invert a:focus-visible{outline-color:var(--surface)}
body[data-header="rail"] header a:focus-visible{outline-color:var(--surface)}
.eyebrow{font-size:${TYPE.eyebrow.min}px;letter-spacing:${TYPE.eyebrow.ls};text-transform:uppercase;font-weight:700;color:var(--accent);margin:0 0 12px}
.bar{display:block;width:56px;height:var(--bw);background:var(--accent);margin:0 0 20px}
${
  t.shape.rule === "tag"
    ? `/* The section marker is a filled label, not a rule. One device per theme.
   The inverted and closing bands are re-coloured further down, after the band
   rules that would otherwise paint this label onto its own background. */
.eyebrow{display:inline-block;background:var(--accent);color:var(--accent-ink);padding:5px 10px 4px;margin-bottom:14px;letter-spacing:.09em}`
    : ""
}
${
  t.shape.rule === "index"
    ? `/* The bands are numbered from a CSS counter. No markup, no copy, and it is
   the device that makes this theme read as a document rather than a page. */
main{counter-reset:band}
.band h2::before{counter-increment:band;content:counter(band,decimal-leading-zero);display:block;font-family:${t.font.body};font-size:12px;font-weight:700;letter-spacing:.16em;color:var(--accent);margin-bottom:11px}
.band.final h2::before,.band.invert h2::before{color:var(--accent-ink)}
.band.invert h2::before{color:var(--surface)}`
    : ""
}
.stars{color:var(--accent);letter-spacing:2px;font-size:15px;white-space:nowrap}
.star-off{opacity:.28}

/* header */
header{background:var(--surface);border-bottom:${t.shape.rule === "double" ? "3px double var(--line)" : "1px solid var(--line)"};position:sticky;top:0;z-index:10}
/* Issue #437: on a short screen (a desktop at 400% zoom is about 320 by 200
   CSS px, a phone held sideways about 340 tall) the sticky header and the
   sticky call bar together covered all but 13px of the page. Below 360px of
   height the header scrolls away with the page and jumps stop reserving room
   for it; the call bar stays as the one docked control. :root outranks the
   html selector of the jump clearance rule that comes later. */
@media (max-height:360px){header{position:static}:root{scroll-padding-top:0}}
/* Printed, a sticky header is drawn wherever the page was scrolled to: off
   page 1 and over a heading partway down the document. Paper has no scroll,
   so in print the header stays at the top of the page like any other block. */
@media print{header{position:static}}
/* Browsers leave backgrounds off paper by default, so light text on a dark
   band (the hero, the call button, the price list) printed pale grey on white.
   In print each element keeps its own background with its text. A light page
   ground is left to the browser, so the paper is not tinted edge to edge. A
   dark one prints too: its text is light and sits straight on it. The body
   paints the page through html, so both need the rule. */
@media print{${luminance(c.surface) < luminance(c.ink) ? "html,body," : ""}body *{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
/* The header is a grid, not a wrapping flex row.
   Flex wrap moves an item that does not fit to the next line instead of
   shrinking it, so a brand lockup and a ten digit phone button could not share
   a row and the header became three rows and 150px of a 844px phone screen.
   A two area grid with a minmax(0,1fr) brand column forces the name to
   truncate and guarantees the header is exactly two rows on a phone. */
.hbar{display:grid;grid-template-columns:minmax(0,1fr) auto;grid-template-areas:"brand call" "nav nav";align-items:center;gap:6px 12px;padding:9px 20px}
.brand{grid-area:brand}
.hcall{grid-area:call}
nav{grid-area:nav;min-width:0;display:flex;gap:18px;overflow-x:auto;padding-bottom:2px;-webkit-overflow-scrolling:touch;scrollbar-width:none}
nav::-webkit-scrollbar{display:none}
/* The scroll signal (Brendan's ruling 2026-09-26, audit item 11). The scroller
   hides its scrollbar, so a link cut at the edge was the only hint there was
   more, and it read as a clipping fault. The nav's own right edge now fades
   out over 32px. It is a mask, not an overlay, so it fades to whatever the
   header paints underneath, the page surface or the rail's ink, and it takes
   no colour pair. Nothing here has height, so the header's two rows and the
   fold guarantee (docs/05 6.1) do not move.
   Where scroll driven animation exists, the fade is tied to the nav's own
   scroll: full at the start, gone at the end so the last link reads whole,
   and absent when the links fit, because a nav that does not scroll has an
   inactive timeline and the animation never applies. Elsewhere the fade is
   always on, and a trailing spacer, 14px plus the 18px gap, lets the last
   link scroll clear of it; the cost there is a nav that fits sitting 16px
   off a centred header's axis. Scroll padding keeps a link that takes
   keyboard focus clear of the fade in both. No JavaScript in either. */
@property --nav-fade{syntax:"<length>";inherits:false;initial-value:0px}
nav{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - var(--nav-fade)),transparent);mask-image:linear-gradient(to right,#000 calc(100% - var(--nav-fade)),transparent);scroll-padding-inline-end:32px}
@supports (animation-timeline:scroll()){
  nav{animation:nav-fade linear both;animation-timeline:scroll(self inline)}
  @keyframes nav-fade{0%,85%{--nav-fade:32px}100%{--nav-fade:0px}}
}
@supports not (animation-timeline:scroll()){
  nav{--nav-fade:32px}
  nav::after{content:"";flex:0 0 14px}
}
/* Keyboard focus in the nav (issue #433). Chrome scrolls a fully hidden link
   into view when it takes focus but leaves one that is already partly visible
   where it is, so a link cut at the edge stayed cut, under the fade, with half
   its focus ring. While a key has put focus inside the nav it wraps the way it
   does on a wide screen, so every link is whole. Touch, mouse and the page at
   rest keep the scroller and the two row header. No JavaScript. */
nav:has(:focus-visible){overflow:visible;flex-wrap:wrap;-webkit-mask-image:none;mask-image:none;animation:none}
nav:has(:focus-visible)::after{display:none}
nav a{white-space:nowrap;text-decoration:none;color:var(--ink-muted);font-size:15px;padding:4px 0}
nav a[aria-current]{color:var(--ink);font-weight:600;box-shadow:inset 0 -2px 0 var(--accent)}
/* The brand is a mark, not a text node: a monogram plate, the name, and the
   town under it. It truncates rather than pushing the call button into the
   gutter, which a long business name used to do. */
.brand{display:flex;align-items:center;gap:10px;text-decoration:none;min-width:0}
.bmark{position:relative;flex:0 0 auto;width:36px;height:36px;display:flex;align-items:center;justify-content:center;font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:15px;letter-spacing:.02em}
.btext{display:flex;flex-direction:column;min-width:0;gap:1px}
/* The name wraps to a second line rather than truncating. A business name cut
   off mid word is the one thing on this page that cannot look generated, and
   two lines of a logotype is normal typesetting. Issue #388: a three word
   uppercase name (HALVERNOOK HEATING AND COOLING) needs three lines on a phone,
   and a two line clamp hid "Cooling", so the clamp allows three. */
.bname{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:16px;line-height:1.12;letter-spacing:-.01em;text-transform:${t.font.headingTransform};display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.bsub{font-size:10px;line-height:1.3;letter-spacing:.06em;text-transform:uppercase;color:var(--ink-muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
${brandCss}
.hcall{justify-self:end;text-decoration:none;font-weight:700;white-space:nowrap;background:var(--accent);color:var(--accent-ink);font-size:14px;padding:10px 12px;border-radius:var(--radius);min-height:44px;display:inline-flex;align-items:center}
/* Issue #384: at 320px a single long word in the name (HALVERNOOK, Cobbanridge)
   was wider than the name column and was clipped mid word. Below 360px the
   name and the call button each give up a little room so the longest word fits. */
@media (max-width:359px){
  .bname{font-size:14px}
  .hcall{font-size:13px;padding:10px 9px}
}
/* Issue #388: below 360px the name column is about 83px, so the same name
   takes four lines. Four lines at 14px keep the header at 128px, inside the
   #382 jump clearance. */
@media (max-width:359px){
  .bname{-webkit-line-clamp:4}
}
/* Issue #704: with wider text spacing (WCAG 1.4.12) the call button took its
   full width and left the name column narrower than one word. On a phone the
   brand never shrinks below its longest word: the call button drops to its own
   row instead. At normal spacing the two still share the first row. */
@media (max-width:759px){
  body:not([data-header="stacked"]) .hbar{display:flex;flex-wrap:wrap}
  body:not([data-header="stacked"]) .brand{flex:1 1 auto;width:min-content;min-width:0;max-width:100%}
  body:not([data-header="stacked"]) .hcall{margin-left:auto}
  body:not([data-header="stacked"]) nav{order:1;flex:0 0 100%}
  .bname{overflow-wrap:break-word;-webkit-line-clamp:4;max-width:100%}
  .bsub{white-space:normal;overflow-wrap:break-word;max-width:100%}
  /* Issue #714: a one-word 34-letter name must wrap rather than widen the page. */
  body{overflow-wrap:break-word}
  .wrap>*,.band-body>*,.fgrid>*,.tb-item,.nl-lead fieldset>*{min-width:0}
  .hm-name{max-width:100%}
}
/* A stacked header turns .hbar into a column. It inherited flex-wrap:wrap from
   the bar header, and a wrapping column container sizes its single flex line to
   the widest item's max-content width, so the scrolling nav stopped being
   scrollable and pushed the document to 556px at a 390px viewport. Column
   headers never wrap: nowrap, an explicit 100 percent nav, and min-width:0 so
   the overflow lands inside the nav where it belongs. */
body[data-header="stacked"] .hbar{grid-template-columns:minmax(0,1fr);grid-template-areas:"brand" "call" "nav";justify-items:center;gap:8px;text-align:center}
/* The mark sits beside the name rather than above it, even in a column header.
   Stacking them cost 36px of a sticky header and put a second copy of the mark
   directly above the crest in the hero. */
body[data-header="stacked"] .brand{flex-direction:row;gap:10px;text-align:center;max-width:100%}
body[data-header="stacked"] .btext{align-items:center}
/* The hero carries the town in its own eyebrow, so the header lockup drops it
   on a phone rather than spending a line on it twice. */
body[data-header="stacked"] .bsub{display:none}
body[data-header="stacked"] .hcall{justify-self:center}
/* Centered when the links fit, flush left when they overflow, which keeps the
   first link reachable in the scroller. The plain flex-start declaration is the
   fallback where the safe keyword is not understood. */
/* No leading spacer to match the trailing one. It would re-centre a nav that
   fits, which sits 16px left of the axis, but it indents the first link 32px
   on every nav that overflows, and the overflowing nav is the common case. */
body[data-header="stacked"] nav{width:100%;max-width:100%;min-width:0;justify-content:flex-start;justify-content:safe center}
body[data-header="split"] nav{border-top:1px solid var(--line);padding-top:10px;margin-top:2px}
/* The rail inverts the whole header onto ink. The call button goes to the page
   surface rather than the accent, because an accent button on ink is 2:1 and
   1.4.11 wants 3:1 on a control's own edge. The top hairline keeps the rail from
   merging with the preview notice, which is the bar a prospect actually sees. */
body[data-header="rail"] header{background:var(--ink);border-bottom:0;border-top:1px solid color-mix(in srgb, var(--surface) 26%, var(--ink))}
body[data-header="rail"] .bname{color:var(--surface)}
body[data-header="rail"] .bsub{color:var(--inverse)}
body[data-header="rail"] nav a{color:color-mix(in srgb, var(--surface) 74%, var(--ink))}
body[data-header="rail"] nav a[aria-current]{color:var(--surface);box-shadow:inset 0 -2px 0 var(--surface)}
body[data-header="rail"] .hcall{background:var(--surface);color:var(--ink)}

/* hero */
/* The hero holds the first screen on a phone. Two reasons, and the second is
   the load bearing one: a hero shorter than the screen leaves a thin site
   looking like a fragment, and the sticky call bar is clamped inside .tail,
   so the hero being at least a screen tall is what guarantees the bar starts
   below the fold no matter how little the business gave us. vh first for
   browsers without svh. */
.hero{position:relative;overflow:hidden;padding:calc(var(--band-y) * 1.05 + var(--edge-h)) 0 var(--band-y);border-bottom:1px solid var(--line);min-height:calc(100vh - var(--callbar-h));min-height:calc(100svh - var(--callbar-h));display:flex;flex-direction:column;justify-content:flex-start;justify-content:safe center}
/* A four fact business has a short hero, and a short hero top aligned in a full
   screen box is a void with a button in it, which is worse than the overlap
   this rule exists to prevent. Centering turns the same content into a composed
   first screen. It has no effect on a hero that is already taller than the box,
   which is every theme on a business with material, so the tall case is
   untouched. */
.tail{position:relative}
/* The hero is a flex column, and a flex item with auto side margins shrinks to
   its content instead of stretching. The wrap has margin:0 auto, so it was
   sized by the headline: at 1280 the hero's left edge sat at 205, 320 or 438
   depending on the page while the header and every band sat at 70, and at 390
   dispatch's card grew wider than the screen and lost its right border to the
   hero's overflow clip. Full width puts it back on the page's one left edge. */
.hero>.wrap{width:100%}
/* The signature edge. Full bleed, directly under the header, and the first
   colour on the page after the business name. It is painted as a background
   layer on an element that spans the whole hero, which is what lets one theme
   turn it into a bracket down the left side as well without extra markup. */
.hero-edge{position:absolute;inset:0;pointer-events:none;background-image:var(--edge);background-size:100% var(--edge-h);background-position:top left;background-repeat:no-repeat}
.hero .lead{font-size:var(--f-lead);color:var(--ink);margin:18px 0 26px;max-width:54ch}
.hero.stacked h1{max-width:17ch}
.hero .grid{display:grid;gap:32px}
.hero.panel .visual{margin-top:36px;max-width:780px;min-height:210px}
.hero.stacked .visual{margin-top:38px;min-height:220px}
.hero-copy{position:relative}
/* The hero mark. One theme sets the business name as a crest above the
   headline; the rest carry it in the header only, so this is display:none
   almost everywhere and the markup stays identical across themes. */
.heromark{display:none}
.hm-mark{display:flex;align-items:center;justify-content:center;width:58px;height:58px;font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:23px;letter-spacing:.02em}
.hm-name{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:15px;letter-spacing:.18em;text-transform:uppercase}
.hm-est{font-size:11px;letter-spacing:.2em;text-transform:uppercase;display:flex;align-items:center;gap:10px}
.hm-est::before,.hm-est::after{content:"";width:22px;height:1px;background:currentColor}
/* The card hero. The page is the counter and this is the notice pinned to it:
   the copy is framed, the proof line is the frame's own footer, and the image
   slot is a strip. A tall photo panel is a promise of material this business may
   not have, and the median prospect has four facts. */
.hero.card{background:var(--surface-alt);padding:calc(20px + var(--edge-h)) 0 var(--band-y)}
.hero.card .hero-copy{background:var(--surface);border:var(--bw) solid var(--ink);padding:22px 20px;box-shadow:${depth.plate}}
.hero.card .lead{margin:14px 0 22px}
.hero.card h1{max-width:18ch}
.hero.card .proofstrip{margin:22px -20px -22px;padding:13px 20px;background:var(--surface-alt);border-top:var(--bw) solid var(--ink)}
.hero.card .takeaways{border-width:0 0 0 var(--bw);padding:2px 0 2px 15px;background:none}
.hero.card .visual{margin-top:14px;min-height:88px;flex-direction:row;align-items:flex-end;gap:12px;padding:15px;background:linear-gradient(135deg, var(--ink) 0%, color-mix(in srgb, var(--ink) 72%, var(--accent)) 100%)}
/* The name wraps beside the chip rather than truncating. Docs/05 5.2.1: a
   business name cut off mid word is the one thing that cannot look generated. */
.hero.card .visual-note{margin-left:auto;white-space:nowrap}
.hero.card .visual-mark{font-size:88px;top:-14px;right:8px;opacity:.14}
/* The proof plate. Value over label, hairline between cells: the numbers are
   the largest thing in the row, which is the one finding the teardowns agreed
   on across every vertical. */
.proofstrip{display:grid;grid-template-columns:1fr;margin-top:26px}
.ps-item{display:flex;flex-direction:column;gap:2px;color:var(--ink-muted)}
.ps-v{display:flex;align-items:center;gap:8px;font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:19px;line-height:1.15;letter-spacing:-.01em;color:var(--ink)}
.ps-v .stars{font-size:13px;letter-spacing:1px}
.ps-l{font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--ink-muted)}
${proofCss}
${
  centered
    ? `/* The centered hero. One theme composes on an axis instead of a left edge,
   which is a structural difference and not a style, so it is declared in the
   theme and applied only to the first screen. Bands stay left aligned, because
   centered body copy at 62 characters is a readability defect. */
.hero .hero-copy{text-align:center;display:flex;flex-direction:column;align-items:center}
.hero h1,.hero .lead,.hero p{margin-left:auto;margin-right:auto}
.hero .actions{justify-content:center}
.hero .proofstrip{justify-content:center}
.hero{padding-top:calc(var(--band-y) * .72 + var(--edge-h))}
.hero .eyebrow{width:100%}
.heromark{display:flex;flex-direction:column;align-items:center;gap:9px;margin-bottom:20px}
/* The photo panel sits outside the copy column, so it centres on the same axis
   by its own margins once the wrap is the full measure. */
.hero .visual{margin-left:auto;margin-right:auto}
/* The takeaways box is a list, so it stays left set inside the centred column.
   Centred, each line floated away from its own marker. */
.hero .takeaways{text-align:left}
.hm-mark{width:52px;height:52px;font-size:21px}`
    : ""
}
${
  t.layout.heroInverted
    ? `.hero{background:var(--accent);color:var(--accent-ink);border-bottom:0}
/* The signature edge is drawn in accent, which is invisible on an accent hero.
   It is redrawn in the ink that sits on top of it. */
.hero .hero-edge{background-image:linear-gradient(180deg, var(--accent-ink) 0 2px, var(--accent) 2px 5px, var(--accent-ink) 5px 7px)}
.hero .lead,.hero p{color:var(--accent-ink)}
.hero .eyebrow{color:var(--accent-ink)}
.hero .btn.solid{background:var(--surface);color:var(--ink)}
.hero .btn.ghost{border-color:var(--accent-ink);color:var(--accent-ink);box-shadow:0 0 0 3px transparent, 0 0 0 4px var(--accent-ink)}
.hero .bar,.hero .stars{background:none;color:var(--accent-ink)}
.hero .proofstrip{border-color:color-mix(in srgb, var(--accent-ink) 34%, transparent);box-shadow:0 0 0 1px color-mix(in srgb, var(--accent-ink) 34%, transparent), 0 0 0 3px transparent, 0 0 0 4px color-mix(in srgb, var(--accent-ink) 34%, transparent)}
.hero .ps-item+.ps-item{border-color:color-mix(in srgb, var(--accent-ink) 34%, transparent)}
.hero .ps-v,.hero .ps-l{color:var(--accent-ink)}
.hero .hm-mark{color:var(--accent-ink);box-shadow:0 0 0 1px var(--accent-ink), 0 0 0 3px var(--accent), 0 0 0 4px var(--accent-ink)}
.hero .visual{background:linear-gradient(135deg, var(--surface) 0%, var(--surface-alt) 100%);color:var(--ink);border:1px solid color-mix(in srgb, var(--accent-ink) 30%, transparent)}
.hero .visual-mark{opacity:.12}
.hero .takeaways{border-color:var(--accent-ink);background:none}
.hero .takeaways li{color:var(--accent-ink)}
.hero .takeaways li::before{background:var(--accent-ink)}`
    : ""
}
/* The motif: the theme's one graphic move, composed for this tenant.
   ${p.motif.label}. ${p.motif.note}
   It is emitted last among the hero rules on purpose, because the inverted hero
   above redraws the signature edge in its own ink and a motif that changes that
   edge has to win. Nothing in here may set type, density, radius, or the header,
   hero, list and inversion variants: those are theme identity, INV-19, and the
   structural leakage test asserts it rather than trusting it. */
${p.motif.heroCss}

/* The photo slots.
   Empty is the normal state until an owner sends their own pictures, and an
   empty grey rectangle reads as an image that failed to load. These are drawn
   panels instead: the theme's texture, the monogram, and a plate naming the
   photograph that belongs here in the owner's own words. */
.visual{position:relative;display:flex;flex-direction:column;justify-content:flex-end;align-items:flex-start;gap:8px;min-height:240px;padding:20px;border-radius:var(--radius);background:linear-gradient(135deg, color-mix(in srgb, var(--accent) 92%, black) 0%, color-mix(in srgb, var(--accent) 66%, var(--ink)) 100%);color:var(--accent-ink);overflow:hidden}
.visual-tex{position:absolute;inset:0;background-image:var(--tex);background-size:var(--tex-size);opacity:.55;pointer-events:none}
.visual-mark{position:absolute;right:-4px;top:-26px;font-family:${t.font.heading};font-size:150px;line-height:1;font-weight:${t.font.headingWeight};letter-spacing:-.04em;opacity:.17}
.visual-mark .vm-ico{display:block;width:1em;height:1em}
/* The type plate (docs/05 7.0). The trade and the town set as a sign in the
   theme's heading face, on the accent, with the trade's icon cut in where the
   monogram was. accent-ink on accent is the pair checkPresentation holds; the
   town chip reverses it. */
.visual.tplate{justify-content:flex-end;background:var(--accent);color:var(--accent-ink)}
.tp-body{position:relative;display:flex;flex-direction:column;align-items:flex-start;gap:14px;min-width:0;max-width:100%}
.tp-word{font-family:${t.font.heading};font-weight:${t.font.headingWeight};text-transform:${t.font.headingTransform};font-size:clamp(40px, 12vw, 88px);line-height:.94;letter-spacing:-.035em;overflow-wrap:anywhere}
.tp-word.mid{font-size:clamp(32px, 9.2vw, 68px)}
.tp-word.long{font-size:clamp(26px, 7vw, 46px);line-height:1.02;letter-spacing:-.02em}
.tp-town{font-size:12px;line-height:1.3;letter-spacing:.14em;text-transform:uppercase;font-weight:700;padding:6px 10px;background:var(--accent-ink);color:var(--accent)}
${plateCss}
/* The lean hero, no photo slot, on a phone: the plate leads and takes the
   room a centred short hero used to leave empty above the name. */
@media (max-width:759px){
  /* The hero box runs past the fold by the header's height (6.1), so the
     plate may only grow into what is on the first screen: the bottom padding
     keeps the copy and its call button above 844 with the notice on. */
  .hero.lean{padding-bottom:150px}
  .hero.lean>.wrap{flex:1 1 auto;display:flex;flex-direction:column;gap:0}
  .hero.lean .visual{order:-1;flex:1 1 auto;margin:0 0 26px;min-height:190px}
  /* Issue #412: the promise and offer heroes keep the copy first and wrap the
     plate in .vis-wrap, so the wrapper is the flex child that grows into the
     room under the call button, and the 150px kept for copy under a leading
     plate goes back to the hero's own bottom band. Without it that room is an
     empty band under the plate. */
  .hero.lean.promise,.hero.lean.offer{padding-bottom:var(--band-y)}
  .hero.lean.promise>.wrap>.vis-wrap,.hero.lean.offer>.wrap>.vis-wrap{flex:1 1 auto;display:flex;flex-direction:column}
  .hero.lean.promise>.wrap>.vis-wrap>.visual,.hero.lean.offer>.wrap>.vis-wrap>.visual{margin:0}
}
@media (min-width:760px){
  .hero.split .visual.tplate{min-height:360px}
  .hero.stacked .visual.tplate,.hero.panel .visual.tplate{min-height:260px}
  /* From 760 the plate sits in a column, not the full viewport, so a size read
     off vw broke the word mid-letter ("Plumb|ing" at 768, "Heatin|g" at 1024).
     Cap it by the plate's own width. Widest 8 letter noun: 5.44em uppercase
     (Archivo 800), 4.45em otherwise; widest 13: 8.91em and 6.70em. */
  .visual.tplate{container-type:inline-size}
  .tp-word{font-size:min(88px, ${tpCap(t).word}cqi)}
  .tp-word.mid{font-size:min(68px, ${tpCap(t).mid}cqi)}
}
/* Grain, docs/05 5.5: drawn in the text colour of its ground, so the worst
   pixel is what checkPresentation measures. */
.grain{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;opacity:${grainFor(t).opacity};color:var(--ink)}
.hero>.wrap,.band>.wrap{position:relative}
.band.invert .grain{color:var(--surface)}
.band.final .grain{color:var(--accent-ink)}
${t.layout.heroInverted ? ".hero .grain{color:var(--accent-ink)}" : ""}
.visual-note{position:relative;display:inline-flex;align-items:center;gap:8px;font-size:11px;letter-spacing:.08em;text-transform:uppercase;padding:6px 11px;border:1px solid color-mix(in srgb, currentColor 45%, transparent);border-radius:calc(var(--radius) / 2)}
.visual-note::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor;flex:0 0 auto}

/* trust bar */
.trustbar{background:var(--accent);color:var(--accent-ink)}
.trustbar .wrap{display:grid;grid-template-columns:1fr 1fr;padding:0 20px}
.tb-item{display:flex;flex-direction:column;gap:2px;line-height:1.2;padding:14px 16px 14px 0}
.tb-item strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:21px;letter-spacing:-.01em}
.tb-item span{font-size:11px;letter-spacing:.09em;text-transform:uppercase}
.tb-item:nth-child(even){border-left:1px solid color-mix(in srgb, var(--accent-ink) 32%, transparent);padding-left:16px}
.tb-item:nth-child(n+3){border-top:1px solid color-mix(in srgb, var(--accent-ink) 32%, transparent)}
@media (max-width:359px){.tb-item{padding-right:0}}

/* bands */
.band{position:relative;padding:var(--band-y) 0;border-bottom:1px solid var(--line)}
.band.alt{background:var(--surface-alt)}
.band:last-of-type{border-bottom:0}
.band-lead{margin-top:14px;font-size:var(--f-lead)}
/* A band is its head (marker, eyebrow, heading, lead, method, takeaways) and
   its body. The body sits a gap under the head, or beside it from 1040px on
   the kinds that use the width (docs/05 4.1). */
.band-lead+*{margin-top:var(--gap)}
.band-body{margin-top:var(--gap)}
.band-body>:first-child{margin-top:0}
.rev-summary+.reviews{margin-top:18px}
${
  sig === "lift"
    ? `/* A banded section is a plate laid over the page, not a stripe painted on
   it. The corner radius is the tell. */
.band.alt{border-radius:${Math.round(t.shape.radius * 2)}px ${Math.round(t.shape.radius * 2)}px 0 0;border-bottom:0;margin-bottom:-1px;box-shadow:0 -14px 30px -24px rgba(16,24,20,.45)}
.band.alt+.band{border-top:1px solid var(--line)}`
    : `/* The signature edge again, on every banded section. Third sighting on one
   scroll, which is what makes it describable afterwards. */
.band.alt::before{content:"";position:absolute;top:0;left:0;right:0;height:max(3px, calc(var(--edge-h) * .7));background:var(--edge)}${
        p.motif.closesHero
          ? `
/* This motif already closes the hero with the edge, so a tinted first band
   does not draw a second copy of it 1px lower. */
.tail>.band:first-child::before{display:none}`
          : ""
      }`
}
/* One band per page flips onto ink so the scroll has a pulse. Its content is
   cards on the page surface, so every contrast pair inside it is unchanged; only
   the band's own chrome inverts, and it uses surface and --inverse rather than
   accent, because accent on ink measures 1.67 to 3.00 across the five themes. */
.band.invert{background:var(--ink);color:var(--surface);border-bottom:0;border-top:0}
.band.invert h2,.band.invert h3,.band.invert strong{color:var(--surface)}
.band.invert p,.band.invert .band-lead{color:var(--inverse)}
.band.invert .eyebrow{color:var(--surface)}
.band.invert .bar{background:var(--surface)}
.band.invert .stars{color:var(--surface)}
.band.invert .rev-summary{color:var(--surface)}
.band.invert .review,.band.invert .items.cards li{background:var(--surface);color:var(--ink);border-color:transparent}
.band.invert .review blockquote,.band.invert .review strong,.band.invert .items.cards h3{color:var(--ink)}
.band.invert .review p,.band.invert .review figcaption span,.band.invert .items.cards li p{color:var(--ink-muted)}
/* A card on this band is a surface plate. The list rule below paints every
   .meta in surface so a price reads on the ink. That same rule reaches the
   plate and hides the price, cream on cream. The plate keeps an ink price. */
.band.invert .items.cards h3 .meta{color:var(--ink)}
.band.invert .review .stars{color:var(--accent)}
.band.invert .owner-reply strong{color:var(--accent)}
.band.invert .takeaways{background:var(--surface)}
.band.invert .takeaways li{color:var(--ink)}
/* The inverted band used to land only on reviews, process, proof or team.
   The rhythm axis moves it: open-anchor puts it on the first band after the
   hero and close-anchor on the last band before the close, so it now lands on
   lists, tables, prices, hours, a gallery and a call to action as well. Every
   mark those sections draw in the accent or in the ink is invisible or failing
   on an ink band, which is the rule docs/05 section 3 already states and which
   these selectors are the rest of.
   Measured: Lighthouse caught ironwood's numbered list at 1.84 against its own
   inverted band once an amber accent was in play. It was 3.0 with the original
   orange, which is how it survived this long. */
.band.invert .items.numbered .num,
.band.invert .items h3 .meta,
.band.invert .person .cred,
.band.invert .p-label,
.band.invert .p-range,
.band.invert .big-phone,
.band.invert .big-phone a,
.band.invert .hours th,
.band.invert .hours caption,
.band.invert .answer-window{color:var(--surface)}
.band.invert .items.ticks .tick,
.band.invert .slot-dot{background:var(--surface)}
.band.invert .person figcaption span,
.band.invert .person p,
.band.invert address,
.band.invert .hours td,
.band.invert .p-includes,
.band.invert .p-range span,
.band.invert .job figcaption span,
.band.invert .slot-note{color:var(--inverse)}
.band.invert .items.rules li,
.band.invert .items.table,
.band.invert .items.table li,
.band.invert .items.table li:last-child,
.band.invert .prices tr,
.band.invert .prices th,
.band.invert .prices td,
.band.invert .hours th,
.band.invert .hours td{border-color:color-mix(in srgb, var(--surface) 34%, transparent)}
/* A control on the inverted band. The accent on the ink measures 1.67 to 3.00
   across the five themes, so a solid accent button fails 1.4.11 on its own
   edge. The closing band already answered this by going to the page surface,
   and this is the same answer in the same place. */
.band.invert .btn.solid{background:var(--surface);color:var(--ink)}
.band.invert .btn.ghost{border-color:var(--surface);color:var(--surface);text-decoration-color:var(--surface)}
${
  {
    cut: `.band.invert .btn.ghost{background:var(--surface)}
.band.invert .btn.ghost>span{background:var(--ink);color:var(--surface)}`,
    engrave: ``,
    lift: ``,
    frame: `.band.invert .btn.ghost{box-shadow:0 0 0 3px transparent, 0 0 0 4px var(--surface)}`,
    step: `.band.invert .btn{box-shadow:3px 3px 0 color-mix(in srgb, var(--surface) 62%, var(--ink))}`,
    /* Issue #196. */
    drop: `.band.invert .btn.solid{box-shadow:0 6px 0 color-mix(in srgb, var(--surface) 55%, var(--ink))}`,
    flat: ``,
    slab: `.band.invert .btn.solid{box-shadow:0 5px 0 color-mix(in srgb, var(--surface) 55%, var(--ink))}`,
  }[t.shape.depth]
}
.band.final{background:var(--accent);color:var(--accent-ink);border-bottom:0}
.band.final p{color:var(--accent-ink)}
.band.final .eyebrow{color:var(--accent-ink)}
.band.final .btn.solid{background:var(--surface);color:var(--ink)}
.band.final .btn.ghost{border-color:var(--accent-ink);color:var(--accent-ink)}
.band.final .bar{background:var(--accent-ink)}
.band.final::before{display:none}
${
  t.shape.rule === "tag"
    ? `/* A filled label needs its own fill on a band that has already changed
   colour, or it paints white on white. */
.band.final .eyebrow{background:var(--accent-ink);color:var(--accent)}
.band.invert .eyebrow{background:var(--surface);color:var(--ink)}`
    : ""
}

/* lists */
ul,ol{list-style:none;margin:0;padding:0}
.items{display:grid;gap:var(--gap)}
.items li p{margin-top:6px}
.items h3 .meta{display:block;font-size:12px;font-weight:${t.font.headingWeight};color:var(--accent);letter-spacing:.09em;text-transform:uppercase;margin-top:6px}
.items.cards li{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px;box-shadow:var(--sh-plate)}
.band.alt .items.cards li{border-color:transparent}
.items.rules li{border-top:1px solid var(--line);padding-top:18px}
.items.numbered li{display:flex;gap:16px;align-items:flex-start}
.items.numbered .num{font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--accent);font-size:26px;line-height:1.1;min-width:44px}
.items.ticks li{display:flex;gap:14px;align-items:flex-start}
.items.ticks .tick{flex:0 0 auto;width:11px;height:11px;margin-top:8px;background:var(--accent);transform:rotate(45deg)}
/* A reference table, not a grid of cards. One column at every width, hairline
   ruled, title left and answer right once there is room. Reads as a list of
   facts a dispatcher would read down. */
.items.table{gap:0;border-top:var(--bw) solid var(--ink)}
.items.table li{border-bottom:1px solid var(--line);padding:13px 0}
.items.table li:last-child{border-bottom:var(--bw) solid var(--ink)}
.items.table li p{margin-top:3px}
.plain{display:grid;gap:10px;grid-template-columns:1fr;margin-top:var(--gap)}
.plain li{padding-left:20px;position:relative;color:var(--ink-muted)}
.plain li::before{content:"";position:absolute;left:0;top:10px;width:8px;height:8px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}
.band.invert .plain li{color:var(--inverse)}
.band.invert .plain li::before{background:var(--surface)}

/* takeaways and named method */
.takeaways{margin:var(--gap) 0 0;padding:20px 22px;border:var(--bw) solid var(--accent);border-radius:var(--radius);background:var(--surface)}
.band.alt .takeaways{background:var(--surface-alt)}
.takeaways ul{display:grid;gap:9px}
.takeaways li{position:relative;padding-left:20px;color:var(--ink);font-weight:500}
.takeaways li::before{content:"";position:absolute;left:0;top:9px;width:9px;height:9px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}
.hero .takeaways{max-width:56ch}
/* The badge follows the lead, so it takes the space the lead used to hand to
   the list, and hands the same space on to whatever follows it. */
.methodname{margin-top:12px;display:flex;flex-wrap:wrap;gap:4px 12px;align-items:baseline}
.band-lead+.methodname{margin-top:18px}
.methodname+*{margin-top:var(--gap)}
.methodname strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};color:var(--accent);font-size:var(--f-h3);text-transform:${t.font.headingTransform}}
.methodname span{color:var(--ink-muted);font-size:15px}
.band.invert .methodname strong{color:var(--surface)}
.band.invert .methodname span{color:var(--inverse)}

/* reviews */
.rev-summary{margin-top:14px;color:var(--ink)}
.reviews{display:grid;gap:var(--gap)}
.review{margin:0;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px;box-shadow:var(--sh-plate)}
.band.alt .review{border-color:transparent}
.review blockquote{margin:10px 0 14px;color:var(--ink);font-size:16px;line-height:1.55}
.review figcaption{display:flex;flex-direction:column;gap:2px;font-size:14px}
.review figcaption span{color:var(--ink-muted)}
.owner-reply{margin-top:14px;padding-top:12px;border-top:1px solid var(--line);font-size:14px}
.owner-reply strong{display:block;margin-bottom:4px;font-size:11px;letter-spacing:.09em;text-transform:uppercase;color:var(--accent)}
/* The reviews empty state. Dashed rather than solid, the same "waiting" mark
   the after photo already carries, so a plate with nothing behind it reads as
   pending rather than as a section that broke. Preview only: this text is
   written to the owner, and it never reaches a real customer's screen. */
.review-empty{display:flex;gap:12px;align-items:flex-start;margin-top:var(--gap);padding:20px 22px;border:var(--bw) dashed var(--accent);border-radius:var(--radius);background:var(--surface)}
.band.alt .review-empty{background:var(--surface-alt)}
.review-empty-dot{flex:0 0 auto;width:9px;height:9px;margin-top:7px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}
.review-empty p{margin:0;color:var(--ink);max-width:58ch}
.review-empty strong{color:var(--ink)}
.band.invert .review-empty{background:var(--surface);border-color:var(--surface)}
.band.invert .review-empty p,.band.invert .review-empty strong{color:var(--ink)}
.band.invert .review-empty-dot{background:var(--accent)}

/* before and after.
   One framed plate per job, split down the middle, register marks in the
   corners, filled with the theme's texture. The job is real: caption, town and
   date are confirmed facts. Only the photograph is missing, and the note under
   the grid says which two photographs, in the owner's words. */
.gallery{display:grid;gap:var(--gap)}
.job{margin:0}
.pair{display:grid;grid-template-columns:1fr 1fr}
.shot{position:relative;aspect-ratio:4/3;display:flex;align-items:flex-end;padding:11px;background-color:var(--surface-alt);background-image:var(--tex);background-size:var(--tex-size);border:1px solid var(--line);color:var(--ink-muted);overflow:hidden}
.band.alt .shot{background-color:var(--surface)}
.shot.before{border-right:0;border-radius:var(--radius) 0 0 var(--radius)}
.shot.after{border-left:1px dashed var(--line);border-radius:0 var(--radius) var(--radius) 0;background-color:color-mix(in srgb, var(--accent) 8%, var(--surface-alt))}
.band.alt .shot.after{background-color:color-mix(in srgb, var(--accent) 8%, var(--surface))}
.shot::before,.shot::after{content:"";position:absolute;width:13px;height:13px;opacity:.55}
.shot::before{left:9px;top:9px;border-left:1px solid currentColor;border-top:1px solid currentColor}
.shot::after{right:9px;bottom:9px;border-right:1px solid currentColor;border-bottom:1px solid currentColor}
.shot-tag{position:relative;background:var(--surface);border:1px solid var(--line);padding:4px 9px;font-size:10px;letter-spacing:.12em;text-transform:uppercase;font-weight:700;color:var(--ink)}
.band.alt .shot-tag{background:var(--surface-alt)}
.job figcaption{margin-top:11px;display:flex;flex-direction:column;gap:2px;font-size:14px}
.job figcaption strong{font-size:15px}
.job figcaption span{color:var(--ink-muted)}
.slot-note{display:flex;gap:10px;align-items:flex-start;margin-top:var(--gap);font-size:13px;color:var(--ink-muted);max-width:62ch}
.slot-dot{flex:0 0 auto;width:9px;height:9px;margin-top:6px;background:var(--accent);border-radius:${soft ? "50%" : "1px"}}

/* pricing */
.pricing{display:grid;gap:var(--gap)}
.prices{width:100%;border-collapse:collapse}
.prices,.prices tbody,.prices tr,.prices th,.prices td{display:block;width:100%}
.prices tr{padding:16px 0;border-bottom:1px solid var(--line)}
.prices th,.prices td{text-align:left;padding:0;font-weight:400}
.prices td{margin-top:6px}
.p-label{display:block;font-weight:700;color:var(--ink)}
.p-includes{display:block;font-size:14px;color:var(--ink-muted);margin-top:3px}
.prices .p-range{font-family:${t.font.heading};font-weight:${priceWeight(t)};color:var(--ink);font-size:var(--f-h3)}
.p-range span{color:var(--ink-muted);font-size:14px}
.drivers h3{margin-bottom:6px}

/* people */
.people{display:grid;gap:var(--gap)}
.person{margin:0}
.avatar{position:relative;width:64px;height:64px;border-radius:${soft ? "50%" : "var(--radius)"};background:var(--accent);color:var(--accent-ink);display:flex;align-items:center;justify-content:center;font-family:${t.font.heading};font-size:26px;font-weight:${t.font.headingWeight};margin-bottom:12px;box-shadow:var(--sh-raised)}
.person figcaption{display:flex;flex-direction:column;gap:2px;font-size:14px}
.person figcaption strong{font-size:17px}
.person figcaption span{color:var(--ink-muted)}
.person .cred{color:var(--accent);font-weight:600}
.person p{margin-top:8px;font-size:15px}
${
  headingIsSerif(t)
    ? `/* A serif theme sets a person's name in its heading face at the card
   heading role, h3 (Brendan's ruling 2026-09-26, audit item 14). In the body
   sans at 14px the name was the one line on a review card that looked like
   metadata, and a name is the proof. The town, job and date under it stay a
   caption. The sans themes keep the body face: their heading face is the same
   family or a condensed cut that reads as a label at this size. */
.review figcaption strong,.person figcaption strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:var(--f-h3);line-height:${TYPE.h3.lh};letter-spacing:${TYPE.h3.ls}}
.review figcaption{gap:4px}`
    : ""
}

/* contact */
.contact-grid{display:grid;gap:26px}
.big-phone{font-family:${t.font.heading};font-size:var(--f-h2);font-weight:${t.font.headingWeight};color:var(--ink);margin-bottom:12px;letter-spacing:-.015em}
.big-phone a{text-decoration:none}
address{font-style:normal;color:var(--ink-muted)}
.hours{border-collapse:collapse;width:100%;max-width:380px}
.hours th,.hours td{text-align:left;padding:9px 0;border-bottom:1px solid var(--line);font-weight:400;color:var(--ink-muted);font-size:15px}
.hours th{color:var(--ink);font-weight:600}
.hours caption{text-align:left;padding:0 0 4px;font-weight:600;color:var(--ink);font-size:15px}
.answer-window{margin:0 0 18px;max-width:380px;color:var(--ink);font-size:15px}
.hours td{text-align:right;font-variant-numeric:tabular-nums}

/* actions.
   Two identical stacked rectangles is the cheapest pattern on the web, so the
   shape, the depth and the pressed state come from the theme. Minimum 48px,
   which is above the 44px floor, because these are tapped with a thumb from a
   truck. */
.actions{display:flex;flex-wrap:wrap;gap:12px;margin-top:var(--gap)}
.hero .actions{margin-top:0}
.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;text-decoration:none;font-weight:700;padding:15px 24px;border-radius:var(--radius);min-height:50px;letter-spacing:.005em}
.btn.solid{background:var(--accent);color:var(--accent-ink)}
.btn.ghost{background:transparent;color:var(--ink);border:var(--bw) solid var(--accent)}
.btn:active{transform:translateY(1px)}
${
  {
    cut: `/* The notched corner. No shadow reads on a near black page, so the weight
   lives in the border and the shape is the thing you remember.
   The outlined button is drawn as an accent plate with the page colour clipped
   inside it, because clipping a bordered box cuts the border and leaves an open
   corner that reads as a rendering fault rather than a decision. */
.btn{clip-path:polygon(0 0, 100% 0, 100% calc(100% - 14px), calc(100% - 14px) 100%, 0 100%)}
.btn:active{transform:translateY(2px)}
.btn.ghost{border:0;background:var(--accent);padding:var(--bw)}
.btn.ghost>span{flex:1;display:inline-flex;align-items:center;justify-content:center;padding:13px 22px;background:var(--surface);color:var(--ink);clip-path:polygon(0 0, 100% 0, 100% calc(100% - 12px), calc(100% - 12px) 100%, 0 100%)}
.band.final .btn.ghost{background:var(--accent-ink)}
.band.final .btn.ghost>span{background:var(--accent);color:var(--accent-ink)}
.takeaways{clip-path:polygon(0 0, 100% 0, 100% calc(100% - 18px), calc(100% - 18px) 100%, 0 100%)}
.visual{clip-path:polygon(0 0, 100% 0, 100% calc(100% - 26px), calc(100% - 26px) 100%, 0 100%)}`,
    engrave: `/* One button, and the second action is a rule under a word. A second
   identical rectangle halves the value of the first. */
.btn.solid{box-shadow:${depth.raised}}
.btn.solid:active{box-shadow:${depth.pressed}}
.btn.ghost{border:0;padding-left:2px;padding-right:2px;color:var(--accent);text-decoration:underline;text-decoration-thickness:2px;text-underline-offset:6px}
.hero .btn.ghost,.band.final .btn.ghost{border:0}
.band.final .btn.ghost{color:var(--accent-ink);text-decoration-color:var(--accent-ink)}
/* This theme's second action is a text link by design, so it stays one. */
@media (forced-colors:active){.btn.ghost:not(:focus-visible){outline:0}}`,
    lift: `/* Raised and rounded. The one theme with real shadow, and the pill is its
   silhouette. */
.btn{border-radius:999px;box-shadow:${depth.raised}}
.btn.ghost{box-shadow:none;border-width:2px}
.btn:active{box-shadow:${depth.pressed};transform:translateY(2px)}`,
    frame: `/* A keyline ring around the primary, which is how a plate is engraved. */
.btn.solid{box-shadow:${depth.raised}}
.btn.solid:active{box-shadow:${depth.pressed}}
.btn.ghost{border-width:1px;box-shadow:0 0 0 3px transparent, 0 0 0 4px var(--accent)}
.btn{margin:4px}
.actions{gap:8px}`,
    /* A hard offset that the button presses into when it is tapped. On the
       closing band the offset moves off ink, which would otherwise be a black
       block under a white button on a coloured field, and the outlined button
       keeps the band's own ink rather than inheriting a page surface fill that
       made white text sit on white. */
    step: `.btn{box-shadow:${depth.raised}}
.btn:active{box-shadow:${depth.pressed};transform:translate(3px,3px)}
.hero.card .btn.ghost{background:var(--surface)}
.band.final .btn{box-shadow:3px 3px 0 color-mix(in srgb, var(--ink) 62%, var(--accent))}`,
    /* Issue #196. drop: a pill on a hard drop, pressed down into it. flat: a
       hairline ring and a darkening press, no shadow anywhere. slab: a slab
       under a square control that sinks when pressed. */
    drop: `.btn{border-radius:999px;box-shadow:${depth.raised}}
.btn.ghost{box-shadow:none;border-width:2px}
.btn:active{box-shadow:${depth.pressed};transform:translateY(4px)}
.band.final .btn.solid{box-shadow:0 6px 0 color-mix(in srgb, var(--accent-ink) 30%, var(--accent))}`,
    flat: `.btn.solid{box-shadow:none}
.btn.ghost{border-width:1px}
.btn:active{box-shadow:${depth.pressed};transform:none}`,
    slab: `.btn{box-shadow:${depth.raised}}
.btn.ghost{box-shadow:none}
.btn:active{box-shadow:${depth.pressed};transform:translateY(5px)}
.band.final .btn.solid{box-shadow:0 5px 0 color-mix(in srgb, var(--accent-ink) 30%, var(--accent))}`,
  }[t.shape.depth]
}

/* footer + call bar */
footer{position:relative;background:var(--surface-alt);border-top:${t.shape.rule === "double" ? "3px double var(--line)" : "1px solid var(--line)"};padding:calc(44px + var(--edge-h)) 0 40px;font-size:14px}
footer::before{content:"";position:absolute;top:0;left:0;right:0;height:var(--edge-h);background:var(--edge)}
.fgrid{display:grid;gap:22px}
footer strong{font-family:${t.font.heading};font-weight:${t.font.headingWeight};font-size:16px;text-transform:${t.font.headingTransform};display:block;margin-bottom:6px;color:var(--ink)}
footer p{font-size:14px;color:var(--ink-muted)}
/* The rule is drawn inside the wrap's padding, not on the wrap's own border,
   which ran 20px past the text column on both sides at every width. */
.legal{margin-top:26px;font-size:13px}
.legal::before{content:"";display:block;border-top:1px solid var(--line);margin-bottom:18px}
/* Issue #74: the site's own privacy page and text terms, on every page. Each
   link is at least 24px tall, the WCAG 2.2 minimum target. */
.legal-links{display:flex;flex-wrap:wrap;gap:4px 20px;margin-top:8px}
.legal-links a{display:inline-flex;align-items:center;min-height:24px;color:var(--ink-muted);text-decoration:underline}
/* The sticky call bar.
   It is sticky inside .tail, the block that begins where the hero ends,
   rather than fixed to the viewport. A sticky box cannot be pulled above its
   containing block, so while the hero fills the screen the bar is clamped off
   screen and cannot cover anything in the first viewport. It pins to the bottom
   the moment the reader scrolls into the content, which is where it earns its
   place, and it releases at the end of the content so it never sits on the
   footer. This is the only construction that makes the clearance provable
   instead of nudged: the offending boxes were mid hero, so no amount of padding
   under the hero could move them. See docs/05-design-system.md section 6.1. */
.callbar{position:sticky;bottom:0;z-index:12;display:flex;background:var(--accent);border-top:2px solid color-mix(in srgb, var(--ink) 55%, var(--accent));box-shadow:0 -10px 24px -14px rgba(0,0,0,.55);padding-bottom:env(safe-area-inset-bottom,0px)}
.callbar a{flex:1;display:flex;align-items:center;justify-content:center;color:var(--accent-ink);text-decoration:none;font-weight:700;padding:19px 10px;min-height:56px;letter-spacing:.02em}
.callbar .cb-label{text-align:center}
.callbar .cb-num{white-space:nowrap}
.callbar a+a{border-left:1px solid color-mix(in srgb, var(--accent-ink) 30%, transparent)}
.callbar a:active{background:color-mix(in srgb, var(--accent-ink) 16%, var(--accent))}
/* The preview notice. It is the first bar on the first screen of a cold link,
   so it is a one line ribbon and not a paragraph: it used to take 170 of 844
   phone pixels, which is 20 percent of the only viewport that matters. */
.notice{background:var(--ink);color:var(--surface);font-size:12px;line-height:1.4;padding:7px 0}
.notice .wrap{display:flex;gap:4px 9px;align-items:center;flex-wrap:wrap}
.notice strong{font-size:11px;letter-spacing:.14em;text-transform:uppercase}
.notice span:last-child{color:var(--inverse)}
.notice-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:var(--accent)}

/* The owner block. It closes the envelope the preview notice opens: both sit
   on \`ink\`, both are CustomerReady talking rather than the business, and this
   is the one block on the page with presence rather than the dashed
   "waiting" language the empty photo and review plates use. Those are a gap
   to be filled later; this is an offer, live now. A solid accent cap along
   the top is the one accent mark on the block, because accent text or an
   accent button on ink measures 1.67 to 3.00 across the five themes and
   fails AA, the same reason nothing else on an inverted band is drawn in it. */
.ownerblock{position:relative;background:var(--ink);padding:calc(var(--band-y) * 1.15) 0;border-top:4px solid var(--accent)}
/* No narrower wrap: a 640px centred column put the block's left edge 250px
   inboard of the close above it and the footer below it at 1280. The measure
   is held by the paragraphs' own 56ch cap instead. */
.ob-eyebrow{font-size:${TYPE.eyebrow.min}px;letter-spacing:${TYPE.eyebrow.ls};text-transform:uppercase;font-weight:700;color:var(--surface);margin:0 0 14px}
.ownerblock h2{color:var(--surface)}
.ownerblock p{color:var(--inverse);margin-top:14px;max-width:56ch}
/* The registrant paragraph leads the block, so it is drawn in \`surface\`
   rather than \`inverse\` and set a step up. Both pairs are already held to
   AA on ink by themes.test.ts; this picks the stronger of the two for the
   one sentence the buyer can go verify at a registrar himself. */
.ownerblock .ob-own{color:var(--surface);font-size:17px;line-height:1.5;font-weight:600}
.ob-disclosure{font-size:14px;margin-top:22px;padding-top:18px;border-top:1px solid color-mix(in srgb, var(--surface) 24%, var(--ink))}
.ownerblock .actions{margin-top:26px}
.ownerblock .btn.solid{background:var(--surface);color:var(--ink)}
.ob-report{margin-top:16px;font-size:13px}
.ob-report a{color:var(--inverse);text-decoration:underline;text-decoration-color:color-mix(in srgb, var(--surface) 45%, transparent);text-underline-offset:3px}
.ownerblock a:focus-visible,.ownerblock .btn:focus-visible{outline-color:var(--surface)}

/* Medical and dental on a phone: insurance and cost are the qualification
   gate, so they outrank services, technology and anything else.
   This now reorders inside .tail rather than inside main, which also fixes
   a latent defect: the hero was a flex child of main at the default order of
   0, so a section at order -3 was being placed above the hero. The hero is
   outside .tail, so it can no longer be outranked by anything. */
body[data-pack="medical_dental"] .tail{display:flex;flex-direction:column}
body[data-pack="medical_dental"] .k-insurance{order:-3}
body[data-pack="medical_dental"] .k-financing{order:-2}
body[data-pack="medical_dental"] .k-trust_bar{order:-1}
/* The bar is the last child of .tail and must stay last in the reordered
   column, or it docks in the middle of the page. */
body[data-pack="medical_dental"] .callbar{order:99}

@media (min-width:760px){
  body[data-pack="medical_dental"] .tail{display:block}
  :root{--band-y:${d.band[1]}px}
  /* The call bar is a phone control, and the full screen hero is the phone's
     first impression. Neither applies once there is a pointer and a wide
     viewport, where the header's own number is always in reach. */
  .callbar{display:none}
  .hero{min-height:0}
  .hbar{grid-template-columns:auto minmax(0,1fr) auto;grid-template-areas:"brand nav call";gap:0 28px;padding:11px 20px}
  nav{overflow:visible;flex-wrap:wrap;-webkit-mask-image:none;mask-image:none;animation:none}
  nav::after{display:none}
  .bname{font-size:19px}
  .bmark{width:42px;height:42px;font-size:17px}
  .bsub{font-size:11px}
  .hcall{font-size:16px;padding:11px 16px}
${proofWideCss ? `  ${proofWideCss.split("\n").join("\n  ")}` : ""}
  .trustbar .wrap{display:flex;flex-wrap:wrap;padding:0 20px}
  .tb-item{padding:16px 26px 16px 0}
  .tb-item:nth-child(n+3){border-top:0}
  .tb-item+.tb-item{border-left:1px solid color-mix(in srgb, var(--accent-ink) 32%, transparent);padding-left:26px}
  .hero.split .grid{grid-template-columns:1.08fr .92fr;align-items:center}
  .hero.stacked .visual{min-height:300px}
  .items{grid-template-columns:repeat(2,1fr)}
  .items.rules,.items.numbered{grid-template-columns:1fr 1fr}
  .items.table{grid-template-columns:1fr}
  .items.table li{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,11fr);gap:34px;align-items:baseline;padding:17px 0}
  /* The card stays a posted notice on a wide screen: inset, not stretched.
     Every other theme runs its hero to the full measure, so this is the one
     that reads as an object on the page rather than the page itself. */
  .hero.card .hero-copy{padding:36px 36px;max-width:900px;margin:0 auto}
  .hero.card .proofstrip{margin:30px -36px -36px;padding:15px 36px}
  .hero.card .visual{min-height:124px;padding:20px 24px;max-width:900px;margin:14px auto 0}
  .plain{grid-template-columns:repeat(3,1fr)}
  .reviews{grid-template-columns:repeat(3,1fr)}
  .people{grid-template-columns:repeat(3,1fr)}
  .contact-grid{grid-template-columns:1fr 1fr}
  .fgrid{grid-template-columns:2fr 1fr 1fr}
  .pricing{grid-template-columns:1.4fr 1fr;align-items:start;gap:44px}
  .prices,.prices tbody{display:table;table-layout:fixed}
  .prices tr{display:table-row;padding:0}
  .prices th,.prices td{display:table-cell;padding:16px 0;border-bottom:1px solid var(--line);vertical-align:top}
  .prices td{margin-top:0}
  .drivers .plain{grid-template-columns:1fr}
  body[data-header="split"] nav{border-top:0;padding-top:0;margin-top:0}
  body[data-header="stacked"] .hbar{grid-template-columns:minmax(0,1fr);grid-template-areas:"brand" "call" "nav"}
  body[data-header="stacked"] .brand{flex-direction:row;gap:12px}
  body[data-header="stacked"] .bsub{display:block}
  body[data-header="stacked"] .btext{align-items:center}
  /* Centered only where the nav fits. Centering an overflowing scroller puts
     the first link out of reach on a phone. */
  body[data-header="stacked"] nav{justify-content:center;flex-wrap:wrap}
}
@media (min-width:1040px){
  .items.cards{grid-template-columns:repeat(3,1fr)}
  .k-services .items.cards{grid-template-columns:repeat(2,1fr)}
}
/* Issue #416: services cards run two across from 760px up, so an odd last
   card (three services, five) sat alone in the left column beside an empty
   slot. It takes the whole row instead. On a phone the list is one column and
   this changes nothing. */
.k-services .items.cards>li:last-child:nth-child(odd){grid-column:1/-1}
.btn:hover,.hcall:hover{filter:brightness(1.06)}
/* Issue #712: Windows high contrast (forced colours) drops the fill that draws a
   button, leaving bare text. An inset outline in the text's own colour draws
   the edge again without changing any size. A focused control keeps its own
   focus ring. */
@media (forced-colors:active){.btn:not(:focus-visible),.hcall:not(:focus-visible),.nl-send:not(:focus-visible){outline:2px solid;outline-offset:-2px}}
${kkCss}
@media (prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
`;
}

/**
 * The sticky mobile bar.
 *
 * There is no published lift figure for this pattern on local service sites, so
 * we ship it on mechanism rather than on a number: attention decays sharply
 * below the fold, mobile is 73 to 88 percent of traffic in these categories,
 * and the one vertical where mobile outconverts desktop is the one where the
 * conversion action is a tap to call.
 *
 * The actions are per pack. Zero of six leading dental sites had an insurance
 * check in reach on a phone, and insurance is the hard qualification gate for
 * that category.
 */
function stickyBar(
  facts: BusinessFacts,
  industry: ReturnType<typeof pack>,
  page: SitePage,
  pages: SitePage[],
  direction?: Direction,
): string {
  if (!facts.phone) return "";
  /* Issue #43 left the bar off a sample while the plans' tap-to-call line
     was upcoming. PHONE_EVERY_PAGE_CONFIRMED flipped on with #78, and issue
     #196's directions carry the bar on the three demos, so a sample draws it
     like any site: the number is the sample's own 555-01xx line. */
  const digits = facts.phone.replace(/\D/g, "").slice(-10);
  /* A direction's bar carries the number itself (the mockups' "Call now" bar).
     Issue #408: the number is one unbreakable run, so a label too wide for its
     button (Cobbanridge's half width bar at 320px) wraps after "Call", never
     at the number's hyphen ("555- / 0164"). One outer span is the anchor's
     single flex item, so the label wraps as text. */
  const links: string[] = [
    `<a href="tel:+1${digits}">${direction ? `<span class="cb-label">Call <span class="cb-num">${esc(facts.phone)}</span></span>` : "Call"}</a>`,
  ];

  /* The bar is the same on every page, so its section links cannot assume the
     section is on this one. "Prices" on the about page was a bare #pricing that
     went nowhere. A link resolves to this page's band when it has one, then to
     the first page that does, and is dropped when no page carries it. */
  const jump = (kind: string, label: string) => {
    const home = page.sections.some((s) => s.kind === kind)
      ? page
      : pages.find((p) => p.sections.some((s) => s.kind === kind));
    if (!home) return;
    const href = home === page ? `#${kind}` : `${home.path}#${kind}`;
    links.push(`<a href="${esc(href)}">${label}</a>`);
  };

  // Only when the record says the number takes texts. A text link to a line
  // that cannot receive one is a dead end the caller never hears about. INV-9.
  if (ctaFor(industry.id, facts).secondary.includes("Text Us")) {
    links.push(`<a href="sms:+1${digits}">Text</a>`);
  }
  if (industry.id === "medical_dental") {
    jump("booking", "Book");
    jump("insurance", "Insurance");
  } else if (industry.id === "auto_marine") {
    jump("booking", "Book");
  } else if (industry.id === "showroom_retail") {
    jump("showroom", "Directions");
  } else if (industry.required.includes("pricing")) {
    jump("pricing", "Prices");
  }

  return `<div class="callbar">${links.join("")}</div>`;
}

/* -------------------------------------------------------------------------- */

/**
 * JSON for the inside of a script element. JSON.stringify alone is not safe
 * there: a business name carrying `</script>` closes the element and whatever
 * follows runs as markup (security finding M1, 2026-09-28). Escaping `<`, `>`
 * and `&` as JSON unicode escapes keeps the text out of the HTML tokenizer's reach, and
 * U+2028 and U+2029 are escaped because older parsers treat them as line ends.
 * The output is still valid JSON and parses to the same value. Every JSON-LD
 * block this renderer emits goes through here.
 */
export function jsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** The Ctx offer field: present only when `ctaFor` resolved terms for this record. */
function offerFor(id: Ctx["industry"]["id"], facts: BusinessFacts): Pick<Ctx, "offer"> {
  const cta = ctaFor(id, facts);
  return cta.primaryTerms ? { offer: { label: cta.primary, terms: cta.primaryTerms } } : {};
}

/**
 * Issue #74: the footer link to `/privacy`, which every client site serves in
 * the business's name (`src/app/_lib/legal/tenant.ts`). `/terms` serves only
 * for a tenant whose texting program is on, so the serve route swaps in
 * `LEGAL_LINKS_WITH_TERMS_HTML` for that tenant; the renderer does not know
 * the tenant. A sample on the control host drops this paragraph
 * (`sampleDocument`).
 */
export const LEGAL_LINKS_HTML = '<p class="legal-links"><a href="/privacy">Privacy</a></p>';
export const LEGAL_LINKS_WITH_TERMS_HTML = '<p class="legal-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></p>';

/**
 * Issue #382: the call bar's section links (Prices, Book, Insurance,
 * Directions) are on every page, but the scroll padding that lands a jump
 * clear of the sticky header shipped only in `leadFormCss`. A page with no
 * form (a sample's service pages) put "What it costs" under the header. A
 * page that draws the form already carries this rule, so it is added only
 * where the form is not, and those pages stay byte for byte the same.
 *
 * The bottom line does the same for the call bar on a phone: a control that
 * takes keyboard focus inside the bar's strip counts as in view, so the browser
 * did not scroll and the bar hid it (the About page's lower Call button). It
 * must match the two lines in `leadFormCss` (a test holds them together).
 */
export const JUMP_CLEARANCE_CSS =
  "\nhtml{scroll-padding-top:128px}\n@media (max-width:759px){html{scroll-padding-bottom:calc(var(--callbar-h,66px) + 16px)}}\n";

/**
 * Issue #307 follow-up: the home page with a gallery band for the one owner
 * pair, for a pack in `HOME_PAIR_PLACE_PACKS` whose plan has no gallery band
 * (the record has no confirmed gallery job, so the plan cannot carry one,
 * INV-9). The band goes where the pack's home order puts "gallery", in front of
 * the first band the order puts after it. It is added only when both halves are
 * drawable and clear the pair floor, so an absent or refused pair leaves no
 * empty band. The heading names what the pair is and nothing else: no lead, no
 * claim, no job list. The page as it came, otherwise.
 */
export function pairPlaceFor(page: SitePage, packId: SitePlan["pack"], photos: RenderInput["ownerPhotos"]): { page: SitePage; place?: Section } {
  if (page.path !== "/" || !HOME_PAIR_PLACE_PACKS.has(packId)) return { page };
  if (page.sections.some((s) => s.kind === "gallery") || !drawableOwnerPair(photos)) return { page };
  const order = pack(packId).home;
  const at = order.indexOf("gallery");
  if (at < 0) return { page };
  const next = page.sections.findIndex((s) => order.indexOf(s.kind) > at);
  const place: Section = {
    kind: "gallery",
    heading: "Before and after",
    takeaways: [],
    claims: [],
    items: [],
    bullets: [],
    prices: [],
    gallery: [],
    people: [],
    signals: [],
    priceDrivers: [],
    actions: [],
  };
  const sections = next < 0 ? [...page.sections, place] : [...page.sections.slice(0, next), place, ...page.sections.slice(next)];
  return { page: { ...page, sections }, place };
}

export function renderSite(input: RenderInput): string {
  const { plan, pages, activePath, siteUrl, proof } = input;
  /* Issue #540: a town stored twice is drawn once, in the route, the footer
     and the JSON-LD. The stored facts are not changed. */
  const facts: BusinessFacts = { ...input.facts, serviceArea: distinctPlaces(input.facts.serviceArea) };
  const found = pages.find((p) => p.path === activePath) ?? pages[0];
  if (!found) throw new Error("No pages to render");
  /* Absent or 1 is the page exactly as stored. ADR-0026 migration. */
  const drawn = input.claimsContract === 2 ? drawTemplates(found, facts) : null;
  const placed = pairPlaceFor(drawn ? drawn.page : found, input.plan.pack, input.ownerPhotos);
  const page = withoutEmptyReviews(placed.page, input, facts);
  const templateCells: ReadonlySet<TrustSignal> = drawn ? drawn.cells : new Set();
  const templateRow = page.sections.some(
    (s) => s.kind === "trust_bar" && s.signals.some((c) => templateCells.has(c) && wrappedLines(c.label, TB_LABEL_CHARS) > 2),
  );

  const t = getTheme(plan.theme);
  /* The resolved presentation. The renderer consumes a record, it never derives
     one: derivation happens once, at preview, and is pinned at publish, so a
     paying customer's site does not change appearance because we shipped a new
     accent on a Tuesday. INV-20. */
  const present = resolvePresentation(plan.theme, input.presentation);
  const industry = pack(plan.pack);
  const phone = facts.phone;
  /* Issue #196: the direction, if this theme draws one, and the trust bar it
     folds into the hero. */
  const direction = directionOf(t);
  const foldedTrust = direction?.foldTrustBar ? page.sections.find((s) => s.kind === "trust_bar") : undefined;

  /* Issue #487: town pages are linked from the footer's service area list, so
     fifteen of them never crowd the header menu. */
  const navItems = plan.pages.filter((spec) => pages.some((p) => p.path === spec.path) && townOfPath(spec.path, facts.serviceArea) === undefined);
  const nav = navItems
    .map(
      (spec) =>
        `<a href="${esc(spec.path)}"${spec.path === page.path ? ' aria-current="page"' : ""}>${esc(spec.navLabel)}</a>`,
    )
    .join("");
  const crumbLabel = (path: string) => plan.pages.find((p) => p.path === path)?.navLabel;

  /* Fonts are self-hosted and served from this page's own origin: no
     stylesheet, preconnect or font request leaves for any other host on load.
     INV-30 B4. One preload, the heading face; the rest are @font-face rules
     the browser fetches only when a glyph on the page needs them. */
  const fontLink = fontPreload(t);

  const ctx: Ctx = {
    t,
    facts,
    industry,
    preview: input.previewBanner === true,
    proof,
    path: page.path,
    grains: 0,
    leadForm: leadFormFor(industry.id, facts.practiceArea ? { practiceArea: facts.practiceArea } : {}),
    ...(page.sections.length > 0 ? { lastSection: page.sections[page.sections.length - 1]! } : {}),
    sitePaths: pages.map((p) => p.path),
    templateCells,
    pageHasPricing: page.sections.some((s) => s.kind === "pricing"),
    ...(placed.place ? { pairPlace: placed.place } : {}),
    ...(direction ? { direction } : {}),
    ...(foldedTrust ? { heroTrust: foldedTrust } : {}),
    ...offerFor(industry.id, facts),
    ...(input.ownerPhotos ? { photos: new OwnerPhotoPage(OWNER_POSITIONS[industry.id], input.ownerPhotos) } : {}),
  };

  /* The stock band, if a position resolves on this page. It is appended to the
     markup of the section it follows and is not a band for `bandIndex`, so the
     alternation, the inverted band and every section's own markup are the same
     with it, without it, and when it is skipped. ADR-0020 decision 2. */
  const stockBand = resolveStockBand(industry.id, page, facts, input.stock);

  const isInvert = toneFor(page.sections, present.rhythm);
  let bandIndex = 0;
  /* Issue #626: only the hero draws an h1, so on a page without one (About)
     the first band's heading is the page's h1. */
  const hasHero = page.sections.some((s) => s.kind === "hero");
  /* Issue #487: a town page's photo slot, from the facts this build renders,
     placed after the job it shows. Filled (or removed) per request. */
  const townPhoto = townPhotoIdFor(facts, page.path);
  const townName = townPhoto ? townOfPath(page.path, facts.serviceArea) : undefined;
  let townPhotoSlot = townPhoto && townName ? `\n<!--town-photo:${townPhoto} ${esc(townName)}-->` : "";
  const rendered = page.sections.map((section, i) => {
    if (section.kind === "hero") return { hero: true, html: hero(ctx, section) };
    /* A folded trust bar was drawn inside the hero; it is not a band here. */
    if (section.kind === "trust_bar") return { hero: false, html: section === foldedTrust ? "" : trustBar(section, templateCells) };
    let html = band(ctx, section, bandIndex, isInvert(section.kind), present.rhythm.phase, !hasHero && bandIndex === 0);
    bandIndex += 1;
    if (section.kind === "about" && townPhotoSlot) {
      html += townPhotoSlot;
      townPhotoSlot = "";
    }
    if (stockBand && i === stockBand.afterIndex) html += `\n${atmosphereBand(stockBand)}`;
    return { hero: false, html };
  });

  /**
   * The hero sits outside `.tail`; everything after it sits inside, and the
   * sticky call bar is `.tail`'s last child. A sticky box cannot be pulled
   * above its containing block, so the bar is physically unable to enter the
   * first viewport while the hero fills it. That is what makes the fold
   * clearance provable rather than measured per theme and re-nudged whenever a
   * business has a longer licence number.
   */
  const heroHtml = rendered.filter((r) => r.hero).map((r) => r.html);
  const tailHtml = rendered.filter((r) => !r.hero && r.html !== "").map((r) => r.html);
  const body = `${heroHtml.join("\n")}
<div class="tail">
${tailHtml.join("\n")}
${stickyBar(facts, industry, page, pages, direction)}
</div>`;

  // Never a placeholder: a licence is drawn only with a number someone can look up (CR #66 v6).
  const licence = facts.licenses.find((l) => (l.number ?? "").trim() !== "");

  /* The claim path entrance. Home page only, preview only: an interior page
     is not where the pitch belongs, and a real customer's own live site never
     carries an offer to claim itself. */
  const showOwnerBlock = input.previewBanner === true && page.path === "/";
  const controlUrl = input.controlUrl ?? defaultControlUrl();
  const ownerBlockHtml = showOwnerBlock ? ownerBlock(facts, slugFromSiteUrl(siteUrl), controlUrl) : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(page.title)}</title>
<meta name="description" content="${esc(page.metaDescription)}">
<meta name="theme-color" content="${present.accent.color.accent}">
<link rel="canonical" href="${esc(siteUrl + (page.path === "/" ? "" : page.path))}">
${shareTags(page, siteUrl, input.previewBanner ? null : shareCard(facts, plan.pack))}${(input.favicon ?? FAVICON_SERVED) ? `\n${faviconLink(present, facts.displayName)}` : ""}
${input.previewBanner ? '<meta name="robots" content="noindex, nofollow">' : ""}
${fontLink}
<style>${stripCssComments(`${fontFaceCss(t)}
${fallbackFaceCss(t)}${stylesheet(present)}${ctx.leadDrawn ? leadFormCss(t) : JUMP_CLEARANCE_CSS}${stockBand ? atmosphereCss(t) : ""}${ctx.photos?.drew ? ownerPhotoCss() : ""}${templateRow ? templateCellCss() : ""}${ctx.termsDrawn ? offerTermsCss(t) : ""}${directionCss(present)}${hasHero ? "" : bandH1Css(t)}`)}</style>
<script type="application/ld+json">${jsonForScript(homeBusinessJsonLd(facts, siteUrl, plan.pack))}</script>${page.path === "/" ? "" : `\n<script type="application/ld+json">${jsonForScript(breadcrumbJsonLd(page, siteUrl, facts.displayName, crumbLabel))}</script>`}
</head>
<body data-theme="${t.id}" data-pack="${industry.id}" data-header="${t.layout.header}" data-accent="${present.ids.accent}" data-motif="${present.ids.motif}" data-rhythm="${present.ids.rhythm}">
<a class="skip" href="#main">Skip to content</a>
${
  input.previewBanner
    ? /* Growth's 10i layout, adopted 2026-09-21: attribution in the eyebrow,
         the business name dropped because it renders twice more within 200px.
         The body is GG-P1's approved line, PREVIEW_BANNER_LINE, which says who
         can see the page rather than when it goes live. The visible word
         "Preview" stays: the dot is not disclosure. "CustomerReady" is
         hard-coded in this one string only, so a rename stays cheap. */
      `<div class="notice"><div class="wrap"><span class="notice-dot" aria-hidden="true"></span><strong>CustomerReady Preview</strong><span>${esc(PREVIEW_BANNER_LINE)}</span></div></div>`
    : ""
}
${
  /* Issue #196: the direction's alert ribbon is the record's own response
     promise, verbatim, above the header. No promise on record, no ribbon.
     Issue #424: a labelled aside, so it sits in a landmark like the offer bar. */
  direction?.alert && facts.responsePromise ? `<aside class="alert" aria-label="Response time"><div class="wrap"><p>${esc(holdClock(facts.responsePromise))}</p></div></aside>` : ""
}
<header>
  <div class="wrap hbar">
    ${brandLockup(facts)}
    <nav aria-label="Main">${nav}</nav>
    ${phone ? `<a class="hcall" href="${telHref(phone)}">${esc(phone)}</a>` : ""}
  </div>
</header>
<main id="main">
${body}
</main>
${ownerBlockHtml}
<footer>
  <div class="wrap fgrid">
    <div>
      <strong>${esc(facts.displayName)}</strong>
      ${facts.street ? `<p>${esc(facts.street)}<br>${esc(facts.city ?? "")}, ${esc(facts.region ?? "")} ${esc(facts.postalCode ?? "")}</p>` : ""}
      ${phone ? `<p><a href="${telHref(phone)}">${esc(phone)}</a></p>` : ""}
    </div>
    ${
      facts.serviceArea.length > 0
        ? `<div><strong>Service area</strong><p>${facts.serviceArea.map((town) => townLink(town, pages, page.path)).join(", ")}</p></div>`
        : ""
    }
    ${
      facts.services.length > 0
        ? `<div><strong>Services</strong><p>${esc(facts.services.map((s) => s.name).join(", "))}</p></div>`
        : ""
    }
  </div>
  <div class="wrap legal">
    <p>${esc(facts.legalName)}${licence ? ` &middot; ${esc(licence.kind)} #${esc(licence.number!)}` : ""}</p>
    ${LEGAL_LINKS_HTML}
  </div>
</footer>
</body>
</html>`;
}
