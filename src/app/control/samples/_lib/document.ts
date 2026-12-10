import { SAMPLE_FORM_NOTE, SAMPLE_LABEL, SAMPLE_TITLE_PREFIX } from "@/lib/schemas/sample";
import { LEAD_CONSENT_ATTR, LEAD_FORM_INERT_OPEN } from "@/lib/schemas/lead";
import { MARKETING_ORIGIN } from "@/app/_lib/crawl";
import { SHARE_TAGS } from "@/lib/render/html";
import { SAMPLE_SHOTS, thumbnailAlt } from "../../_components/sample-shots";
import { samplePhotoRoot, samplePhotoSet } from "./photos";

/**
 * A rendered tenant document, made into a sample page. docs/03, INV-10, ruling
 * 2026-09-29 (sprint kk), SG4 to SG6.
 *
 * The production renderer draws the page exactly as it would for a real
 * tenant's preview with no banner (SG7: "a sample is the product as bought
 * today"). This module then changes only what SG4 to SG6 require of a page
 * that serves publicly on the control host:
 *
 *   - SG4(a): the label bar is inserted as the first element in `<body>`,
 *     above the skip link and the site header, drawn from the SG1 flag by the
 *     caller (never authored copy), not dismissible, in the theme's body size
 *     and its own ink on surface pair (the pair every theme is AA tested on).
 *   - SG4(b): `<title>`, `og:title` and `og:description` begin "Sample: ", and
 *     so does the meta description, which chat apps fall back to.
 *   - SG5: `noindex, nofollow` as a meta tag (the route sets the header), the
 *     canonical link removed (the page is not the canonical anything), and
 *     every JSON-LD block removed: "a LocalBusiness block for a business that
 *     does not exist is a fake listing handed to a search engine".
 *   - Internal links re-rooted under `/samples/<slug>`, since the page is
 *     served on the control host, where `/about` is not the sample's page.
 *
 * `sampleDocumentProblems` then checks the result, and a sample with any
 * problem is not served (SG6: no form but the inert sample form, no claim
 * link, no link to a third party; `sampleFormProblems`). A form that is not
 * exactly the inert sample form refuses the page, rather than serving one
 * that might send.
 *
 * Interface wanted from the designer, stated so this can move: a
 * `RenderInput.sample` option on `renderSite` that draws the bar, the
 * prefixes, the robots meta and the base path itself and omits the canonical
 * and JSON-LD. Until it exists this string pass is the implementation, pinned
 * by `document.test.ts`.
 */

export const SAMPLE_BASE = "/samples";

export function sampleHref(slug: string, pagePath: string): string {
  return pagePath === "/" ? `${SAMPLE_BASE}/${slug}` : `${SAMPLE_BASE}/${slug}${pagePath}`;
}

/** Only the first `<body ...>` tag. */
const BODY_OPEN = /<body\b[^>]*>/;

/** `href="/..."` or `href='/...'`, root-relative only; `//host` is another host. */
const ROOT_RELATIVE_HREF = /(\shref=)(["'])(\/(?!\/)[^"']*)\2/g;

const LD_JSON = /\n?<script type="application\/ld\+json">[\s\S]*?<\/script>/g;
const CANONICAL = /\n?<link rel="canonical"[^>]*>/g;
const ROBOTS_META = /\n?<meta name="robots"[^>]*>/g;
const LEGAL_LINKS = /\n?\s*<p class="legal-links">[\s\S]*?<\/p>/g;

function escAttr(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** HTML entities as the renderer writes them, back to text, for re-emitting inside a new attribute. */
function unescHtml(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function prefixed(text: string): string {
  return text.startsWith(SAMPLE_TITLE_PREFIX) ? text : `${SAMPLE_TITLE_PREFIX}${text}`;
}

export const SAMPLE_BAR_CLASS = "sample-bar";

/**
 * A labelled `<section>` is a region landmark, so a screen reader moving by
 * landmarks reaches the "made up" notice too; as a bare `<div>` it sat outside
 * every landmark and was skipped (axe `region`). The note role stays on the text.
 */
export const SAMPLE_BAR_HTML = `<section class="${SAMPLE_BAR_CLASS}" aria-label="Sample site notice"><p role="note">${escAttr(SAMPLE_LABEL)}</p></section>`;

/**
 * Theme tokens only: `--ink` on `--surface` is the pair every theme's body
 * text is contrast tested on (`checkTheme`), here reversed, which has the
 * same ratio. The paragraph inherits that ink: every theme sets `p` to its
 * muted ink, which is tested on the surface, not on the ink, and failed AA
 * reversed in this bar in the first screenshots. `font-size:
 * var(--f-body)` is the page's own body size, and the bar is never smaller
 * than 16px.
 */
const SAMPLE_BAR_CSS = `.${SAMPLE_BAR_CLASS}{position:relative;z-index:20;background:var(--ink);color:var(--surface);text-align:center;padding:12px 20px;font-size:max(var(--f-body),16px);line-height:1.4;font-weight:700}.${SAMPLE_BAR_CLASS} p{margin:0 auto;max-width:60ch;color:inherit}`;

export interface SampleDocumentOptions {
  readonly slug: string;
  /** Every page path the sample has; only these hrefs are re-rooted. */
  readonly pagePaths: ReadonlySet<string>;
}

/**
 * Issue #267: the sample's own gallery shot (the SG4(d) bar in frame) as its
 * share image. Added at serve time, after the build, because the shots'
 * manifest pins the built home page's hash (C8) and a head tag would stale it.
 */
export function withSampleShareImage(html: string, slug: string, pagePath = "/"): string {
  const shot = SAMPLE_SHOTS.find((s) => s.slug === slug);
  if (!shot) return html;
  // Issue #591: the renderer's og:url (the made-up tenant address) is stripped by `sampleDocument`,
  // so each page names its own address on this host. Same host, so SG5 holds; no rel=canonical.
  const url = escAttr(`${MARKETING_ORIGIN}${sampleHref(slug, pagePath)}`);
  // Issue #582: X draws no card without `twitter:card`, and the image needs alt text. The alt is
  // SG4(c)'s thumbnail sentence, so no new wording and no business name alone.
  const alt = escAttr(thumbnailAlt(shot.trade));
  const tags =
    `<meta property="og:type" content="website">\n<meta property="og:url" content="${url}">\n` +
    `<meta property="og:image" content="${MARKETING_ORIGIN}${shot.laptop.w1280}">\n<meta property="og:image:type" content="image/webp">\n` +
    `<meta property="og:image:width" content="1280">\n<meta property="og:image:height" content="800">\n<meta property="og:image:alt" content="${alt}">\n` +
    `<meta name="twitter:card" content="summary_large_image">\n`;
  return html.replace('<meta name="robots" content="noindex, nofollow">', `${tags}<meta name="robots" content="noindex, nofollow">`);
}

/**
 * Issue #280: is `served` what the sample route sends for the built home
 * page `built`? The route adds the share-image tags at serve time
 * (`withSampleShareImage`), so the built bytes are compared after the same
 * transform, never raw. Used by `scripts/sample-shots.ts` before it captures.
 */
export function servedMatchesBuilt(served: string, built: string, slug: string): boolean {
  return served === withSampleShareImage(built, slug);
}

export function sampleDocument(html: string, opts: SampleDocumentOptions): string {
  let out = html;

  out = out.replace(LD_JSON, "").replace(CANONICAL, "").replace(ROBOTS_META, "");
  // Issue #478: the renderer's share tags go; the sample writes its own labelled ones below.
  out = out.replace(SHARE_TAGS, "");
  // Issue #74: a client site's own privacy and text terms. A fictional business has none.
  out = out.replace(LEGAL_LINKS, "");

  out = out.replace(/<title>([\s\S]*?)<\/title>/, (_w, title: string) => {
    const text = prefixed(unescHtml(title));
    return `<title>${escAttr(text)}</title>\n<meta property="og:title" content="${escAttr(text)}">`;
  });
  out = out.replace(/<meta name="description" content="([^"]*)">/, (_w, desc: string) => {
    const text = escAttr(prefixed(unescHtml(desc)));
    return `<meta name="description" content="${text}">\n<meta property="og:description" content="${text}">`;
  });
  out = out.replace("</head>", `<meta name="robots" content="noindex, nofollow">\n<style>${SAMPLE_BAR_CSS}</style>\n</head>`);

  out = out.replace(BODY_OPEN, (body) => `${body}\n${SAMPLE_BAR_HTML}`);

  out = out.replace(ROOT_RELATIVE_HREF, (whole, attr: string, quote: string, target: string) => {
    const cut = target.search(/[?#]/);
    const path = cut === -1 ? target : target.slice(0, cut);
    const rest = cut === -1 ? "" : target.slice(cut);
    if (!opts.pagePaths.has(path)) return whole;
    return `${attr}${quote}${sampleHref(opts.slug, path)}${rest}${quote}`;
  });

  return out;
}

/** `tel:` or `sms:` to `+1 NPA 555-01xx`, nothing else. */
const FICTIONAL_LINE = /^(?:tel|sms):\+1\d{3}55501\d{2}$/;

/** The mailbox domains SG3 allows, the only `mailto:` a sample may carry. */
const RESERVED_MAILTO = /^mailto:[^@]+@(?:example\.com|example\.net|example\.org|(?:[a-z0-9-]+\.)*[a-z0-9-]+\.example)$/i;

/**
 * SG4 to SG6, checked on the finished document. Empty means it may serve.
 * Every check fails closed: a page that cannot be shown to carry the label,
 * or that could send, claim or link out, is not served.
 */
export function sampleDocumentProblems(html: string, slug: string): string[] {
  const out: string[] = [];
  const body = BODY_OPEN.exec(html);
  if (!body) out.push("no <body>");
  else {
    const after = html.slice(body.index + body[0].length).replace(/^\s+/, "");
    if (!after.startsWith(SAMPLE_BAR_HTML)) out.push("SG4(a): the label bar is not the first element in <body>");
  }
  if (html.split(SAMPLE_BAR_HTML).length !== 2) out.push("SG4(a): the label bar must appear exactly once");

  const title = /<title>([\s\S]*?)<\/title>/.exec(html);
  if (!title || !unescHtml(title[1] ?? "").startsWith(SAMPLE_TITLE_PREFIX)) out.push('SG4(b): <title> does not begin "Sample: "');
  for (const prop of ["og:title", "og:description"]) {
    const m = new RegExp(`<meta property="${prop}" content="([^"]*)">`).exec(html);
    if (!m || !unescHtml(m[1] ?? "").startsWith(SAMPLE_TITLE_PREFIX)) out.push(`SG4(b): ${prop} missing or not prefixed`);
  }

  if (!html.includes('<meta name="robots" content="noindex, nofollow">')) out.push("SG5: no noindex, nofollow meta");
  if (/application\/ld\+json/i.test(html)) out.push("SG5: structured data present");
  if (/<link[^>]+rel="canonical"/i.test(html)) out.push("SG5: canonical link present");

  out.push(...sampleFormProblems(html));
  if (/\/claim\b|Claim This Site/i.test(html)) out.push("SG6: a claim link is present");

  for (const m of html.matchAll(/\s(?:href|src|action|formaction|srcset)=["']([^"']*)["']/gi)) {
    const v = (m[1] ?? "").trim();
    if (v.startsWith("#")) continue;
    if (v.startsWith("tel:") || v.startsWith("sms:")) {
      // SG3: a sample's line is in NANPA's fictional block, so a tap rings or texts nobody.
      if (!FICTIONAL_LINE.test(v)) out.push(`SG3: a phone link outside 555-0100 to 555-0199: ${v}`);
      continue;
    }
    if (v.startsWith("mailto:")) {
      if (!RESERVED_MAILTO.test(v)) out.push(`SG6: mailto outside the reserved domains: ${v}`);
      continue;
    }
    // Fonts and the favicon serve on every host from the path alone (INV-30 B3, BACKLOG 10c).
    if (v.startsWith(`${SAMPLE_BASE}/${slug}`) || v.startsWith("/_fonts/") || v.startsWith("/_icon/v1/")) continue;
    // Issue #82: a served sample's own stock photos, from its own photo root only.
    if (samplePhotoSet(slug) && photoLoad(v, slug)) continue;
    out.push(`SG6: a link or load outside the sample: ${v}`);
  }
  return out;
}

/** A src or srcset value made only of this sample's photo files. */
function photoLoad(value: string, slug: string): boolean {
  // The root is made of the slug (lower case words and hyphens) and slashes, nothing a pattern reads.
  const file = new RegExp(`^${samplePhotoRoot(slug)}pexels-\\d+/(?:640|1280|1920)\\.(?:webp|avif)$`);
  const urls = value.split(",").map((part) => part.trim().split(/\s+/)[0] ?? "");
  return urls.length > 0 && urls.every((u) => file.test(u));
}

/** The end of the inert lead form, as the renderer writes it. */
const LEAD_FORM_CLOSE = "</fieldset></form>";
/** SG6's sentence, in the consent element, in place of the consent line and the notice link. */
const SAMPLE_CONSENT = `<p class="nl-consent" ${LEAD_CONSENT_ATTR}>${SAMPLE_FORM_NOTE}</p>`;
/** The elements the inert form is made of; anything else inside it is refused. */
const SAMPLE_FORM_TAGS: ReadonlySet<string> = new Set(["p", "div", "label", "input", "textarea", "button", "span"]);

/**
 * SG6 (docs/03, ruling 2026-09-29) with ADR-0028: a sample may carry exactly
 * the inert sample form and no other. Each form must open with the stored
 * sentinel (`LEAD_FORM_INERT_OPEN`: no action, a disabled fieldset), close
 * with `</fieldset></form>`, carry SG6's sentence as its consent element, and
 * hold nothing but fields and the button: no action or formaction, no
 * `/_lead` reference, no link at all (so no notice link and no consent line's
 * link), no live marker, no nested form or fieldset. Any other form refuses.
 */
export function sampleFormProblems(page: string): string[] {
  const out: string[] = [];
  // The stylesheet names the live state in a selector (`[data-nl-lead="live"]`); only markup counts.
  const html = page.replace(/<style\b[\s\S]*?<\/style>/gi, "");
  const forms = (html.match(/<form\b/gi) ?? []).length;
  const parts = html.split(LEAD_FORM_INERT_OPEN);
  if (forms !== parts.length - 1) out.push("SG6: a form other than the inert sample form is present");
  if (/data-nl-lead="live"|\/_lead\b|\sformaction\s*=/i.test(html)) out.push("SG6: a live form, a /_lead reference or a formaction is present");
  for (const part of parts.slice(1)) {
    const end = part.indexOf(LEAD_FORM_CLOSE);
    if (end < 0) {
      out.push("SG6: the inert sample form is not closed as rendered");
      continue;
    }
    const inner = part.slice(0, end);
    if (!inner.includes(SAMPLE_CONSENT)) out.push("SG6: the sample form does not carry SG6's sentence as its consent element");
    if (/<form\b|<\/form>|<fieldset\b|\saction\s*=|<a\b/i.test(inner)) out.push("SG6: the sample form holds an action, a link or a nested form");
    for (const m of inner.matchAll(/<([a-z][a-z0-9]*)\b/gi)) {
      const tag = (m[1] ?? "").toLowerCase();
      if (!SAMPLE_FORM_TAGS.has(tag)) out.push(`SG6: the sample form holds a <${tag}>`);
    }
  }
  return out;
}
