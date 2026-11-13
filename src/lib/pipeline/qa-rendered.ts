import { drawnFreeOffer, sameActionLabel, type Finding } from "./qa";
import { freeOfferKind, unsupportedOffers } from "@/lib/industry/offers";
import { OWNER_POSITIONS } from "@/lib/design/owner-positions";
import { DIRECTION_TOWN, DIRECTION_WORK } from "@/lib/render/directions";
import { STOCK_MAX_PAGES } from "@/lib/design/stock-positions";
import { leadFormFor, type PackId } from "@/lib/industry/packs";
import {
  LEAD_CONSENT_ATTR,
  LEAD_FORM_ATTR,
  LEAD_FORM_INERT_OPEN,
  LEAD_HONEYPOT_FIELD,
  LEAD_PATH,
  LEAD_TOKEN_FIELD,
  leadFormGoesHere,
  type LeadForm,
} from "@/lib/schemas/lead";
import { OWNER_VARIANT_FORMATS, ownerPhotoProblem, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import { STOCK_VARIANT_WIDTHS, isStockSafeNeighbor, type StockImage } from "@/lib/photos/stock";
import type { BusinessFacts, SectionKind } from "@/lib/schemas/site";
import type { StockPlacedMedia } from "@/lib/schemas/stock";
import { MEDIA_ROUTE } from "./stock";

/**
 * The QA gate over rendered pages. INV-29 conditions S2 and S5, and the band
 * integrity checks that outlived S6.
 *
 * `runQaGate` judges the structured pages a model wrote. This judges the HTML
 * that will actually be served, because the things checked here exist only
 * after render: which URLs an image loads from and where a stock photo sits in
 * the markup. Every finding is a blocker. Nothing here warns.
 *
 * S2. Any `img` src or srcset, `picture` or other `source` src or srcset, CSS
 * `url()` (in a style element or a style attribute), and the other places a
 * page can pull an image from (`input type=image`, SVG `image`, `poster`,
 * `object`, `embed`, legacy `background`, an icon or image preload link, and
 * `og:image` or `twitter:image`) must resolve to our own origin: a relative or
 * root-relative path, or an absolute URL on the site's own canonical origin.
 * Any other host fails, protocol-relative included, and so does any other
 * scheme (`data:`, `blob:`), because neither is a path we serve. What the
 * renderer emits absolute today is navigation and metadata, never a load: the
 * canonical link, JSON-LD `url`, and the claim link. None of those is an image
 * source or a load position and none is scanned as one; an anchor is never
 * read as a load, wherever it points.
 *
 * INV-30 B5. Every other load position is held to the same own-origin test: a
 * `link` whose rel fetches anything (stylesheet, preconnect, dns-prefetch,
 * preload, prefetch, modulepreload, and any rel that is not navigation only),
 * a `script src`, an `iframe` or `frame` src, a `base href` (which would move
 * every relative URL on the page), a `video`, `audio` or `track` src, and in
 * CSS every `@import` and every `url()` in an `@font-face` rule. CSS `url()`
 * elsewhere is an image position under S2. Fonts are self-hosted at
 * `/_fonts/<hash>.woff2`; no third-party font host is exempt.
 *
 * M1, markup the gate reads the way a browser does. Tags, comments and
 * raw-text bodies are read in one pass in document order, with the HTML
 * tokenizer's rules: a tag ends at the first `>` outside a quoted attribute
 * value, a comment ends at `-->`, `--!>`, `<!-->` or `<!--->`, and a script or
 * style body ends at `</script` or `</style` followed by whitespace, `/` or
 * `>`, so `</script x>` closes a script here as it does in a browser. The only
 * script a page may carry is `application/ld+json`, with no `<` anywhere in
 * its text (the renderer writes `<`), so neither `</script` nor `<!--`
 * can end it early or hold it open. No inline event handler, no `javascript:`
 * URL. A raw-text or RCDATA element inside inline SVG or MathML fails, because
 * in foreign content its body is markup and the gate will not guess which.
 * Foreign content runs from `<svg>` or `<math>` to its matching close tag
 * (nesting counted; `<svg/>` opens none), so HTML after a closed icon is read
 * as HTML (ll4).
 *
 * S5, rendered. No stock URL in JSON-LD `image` or `logo` (or any image-shaped
 * key) or in `og:image`; no stock image inside a `section` element (so never
 * inside a review, a testimonial, or any component with a claim), and never
 * outside its own band.
 *
 * Band integrity. Every stock band has a placement record for its position
 * and, where the tenant media rows are given, a row matching on id and alt.
 * The band's image loads only its own placed variants and its alt is the
 * recorded alt. At most one band per page, on at most two pages, never the
 * same photo twice. Its neighbours, as rendered, are safe section kinds.
 *
 * S6, the visible credit line, was retired by the INV-29 bound 6 amendment of
 * 2026-09-26 (docs/03-compliance.md): no customer page carries "Photo by
 * {name} on Pexels" any more, so this gate neither requires the anchor nor
 * compares its name and link to the row. The duties the line stood beside
 * stay elsewhere: S8 writes the author and source into every variant, and the
 * export credits file (P2) tells the customer which photos are stock. Copy
 * that names Pexels still blocks, in `qa-stock.ts` (`stock-credit-in-copy`).
 *
 * Media references, ADR-0019 decision 6 ("the QA gate fails any image not
 * resolving to an approved, licensed media row of the same tenant"). Every
 * `_media/<id>` a page names, anywhere a browser or a crawler could read it,
 * resolves to a stock photo placed for this site or an owner photo in
 * `ownerPhotos`, or the page fails. The ids are read from every image
 * position the S2 scanner knows, from every other attribute value, from style
 * elements, from script bodies, from JSON-LD as parsed (so `\/` and
 * `\u002f` escapes decode first), and from comment text. Comments and
 * raw-text bodies are blanked before tags are read, so nothing inside one is
 * taken for a tag. A bare relative `_media/...` counts wherever it resolves.
 *
 * An owner photo appears only as the picture the renderer draws at its own
 * kind's position (decision 7's fixed map, `OWNER_POSITIONS`): the hero panel,
 * the before or the after shot of a pair, the team photo in a team or bios
 * band, the place photo in a contact, showroom or office band. It loads only
 * variants its approval made, its alt is its media row's alt, it renders once
 * per page, half a pair never renders, and it is never a share image, never
 * structured data, and never anywhere else (the consent's "nowhere else").
 */

export interface RenderedPage {
  readonly path: string;
  readonly html: string;
}

export interface RenderedGateContext {
  /** The site's own canonical URL. An absolute image URL on this origin is ours. */
  readonly siteUrl?: string;
  /** The stock placed for this site, as handed to the renderer. */
  readonly stock?: readonly StockImage[];
  /** The tenant media rows the placements were minted as. When given, every band is held to its row's id and alt. */
  readonly media?: readonly Pick<StockPlacedMedia, "id" | "altText">[];
  /**
   * The owner photos approved and placed for this site, keyed by slot kind
   * (ADR-0019 decision 6). Omitted, none: any `/_media` reference that is not
   * placed stock fails. The gate trusts this map, so a caller builds it from
   * approved rows with unrevoked grants, never from a stored version.
   */
  readonly ownerPhotos?: OwnerPhotoMap;
  /** The pack, for decision 7's position map. Required when `ownerPhotos` is not empty. */
  readonly pack?: PackId;
  /**
   * The confirmed record the page was rendered from, with `pack`, for KK7-F1:
   * the free offer's terms drawn beside every free action. Omitted, a page
   * that draws any `offer-terms` element fails, since the terms cannot be
   * checked against a record the gate was not given.
   */
  readonly facts?: BusinessFacts;
  /**
   * ADR-0028 decision 2. "stored" (the default) is every page as stored and
   * gated at generation and promote: the lead form is inert, with no `action`
   * and a disabled fieldset. "live" is the one response the serve route turns
   * on, whose form posts to `/_lead` on its own host.
   */
  readonly leadFormState?: "stored" | "live";
}

/* -------------------------------------------------------------------------- */
/* A small, strict tag scanner                                                */
/* -------------------------------------------------------------------------- */

interface Tag {
  readonly name: string;
  readonly closing: boolean;
  readonly attrs: ReadonlyMap<string, string>;
  readonly start: number;
  readonly end: number;
}

interface RawText {
  readonly name: "script" | "style";
  readonly attrs: ReadonlyMap<string, string>;
  readonly body: string;
}

/** Markup the scanner read but will not vouch for: every one is a blocker. */
interface Unreadable {
  readonly where: string;
  readonly detail: string;
}

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export function decodeEntities(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|quot|apos|lt|gt|#39);?/gi, (match, code: string) => {
    const c = code.toLowerCase();
    if (c === "amp") return "&";
    if (c === "quot") return '"';
    if (c === "apos" || c === "#39") return "'";
    if (c === "lt") return "<";
    if (c === "gt") return ">";
    const n = c.startsWith("#x") ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : match;
  });
}

const isWs = (c: string | undefined) => c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r";
const isAlpha = (c: string | undefined) => c !== undefined && /^[A-Za-z]$/.test(c);

/**
 * A tag's attributes and where it ends, by the tokenizer's attribute states:
 * a quote opens a value only right after `=`, an unquoted value runs to
 * whitespace or `>`, a duplicate attribute is dropped. `end` is -1 when the
 * document ends inside the tag, which a browser drops, and so does this.
 */
function readTag(s: string, from: number): { end: number; attrs: Map<string, string> } {
  const attrs = new Map<string, string>();
  const n = s.length;
  let i = from;
  while (i < n) {
    const c = s[i];
    if (isWs(c) || c === "/") {
      i += 1;
      continue;
    }
    if (c === ">") return { end: i + 1, attrs };
    let j = i + 1;
    while (j < n && !isWs(s[j]) && s[j] !== "/" && s[j] !== ">" && s[j] !== "=") j += 1;
    const name = s.slice(i, j).toLowerCase();
    i = j;
    while (i < n && isWs(s[i])) i += 1;
    let value = "";
    if (s[i] === "=") {
      i += 1;
      while (i < n && isWs(s[i])) i += 1;
      const q = s[i];
      if (q === '"' || q === "'") {
        const close = s.indexOf(q, i + 1);
        if (close < 0) return { end: -1, attrs };
        value = s.slice(i + 1, close);
        i = close + 1;
      } else if (q !== ">") {
        let k = i;
        while (k < n && !isWs(s[k]) && s[k] !== ">") k += 1;
        value = s.slice(i, k);
        i = k;
      }
    }
    if (!attrs.has(name)) attrs.set(name, decodeEntities(value));
  }
  return { end: -1, attrs };
}

/** Script and style: read, blanked, and checked. */
const RAW_TEXT = new Set(["script", "style"]);
/** RCDATA and raw-text elements whose body is never markup in HTML content. */
const OPAQUE = new Set(["title", "textarea", "iframe", "xmp", "noembed", "noframes", "noscript", "plaintext"]);
/** Opaque elements the renderer never emits, whose body some agent reads as markup or which run to the end of the document. */
const OPAQUE_REFUSED = new Set(["xmp", "noembed", "noframes", "noscript", "plaintext"]);

/**
 * Tags, script and style bodies, and anything unreadable, in one pass in
 * document order with the HTML tokenizer's rules (M1). A comment, a raw-text
 * body and an RCDATA body are skipped exactly as far as a browser skips them
 * and no further, so no markup a browser renders is hidden from the checks.
 */
function scan(html: string): { tags: Tag[]; raw: RawText[]; unreadable: Unreadable[] } {
  const tags: Tag[] = [];
  const raw: RawText[] = [];
  const unreadable: Unreadable[] = [];
  const n = html.length;
  // Open SVG and MathML elements, innermost last. Foreign content lasts until
  // the matching close tag, as a browser's tree builder leaves it, so markup
  // after a closed inline icon is HTML again.
  const foreignOpen: string[] = [];
  let i = 0;
  while (i < n) {
    const lt = html.indexOf("<", i);
    if (lt < 0) break;
    const next = html[lt + 1];
    if (html.startsWith("<!--", lt)) {
      if (html.startsWith(">", lt + 4)) i = lt + 5;
      else if (html.startsWith("->", lt + 4)) i = lt + 6;
      else {
        const a = html.indexOf("-->", lt + 4);
        const b = html.indexOf("--!>", lt + 4);
        i = Math.min(a < 0 ? n : a + 3, b < 0 ? n : b + 4);
      }
      continue;
    }
    if (next === "!" || next === "?" || (next === "/" && !isAlpha(html[lt + 2]))) {
      // Doctype and bogus comments end at the first `>`; `</>` is dropped.
      const gt = html.indexOf(">", lt + 2);
      i = gt < 0 ? n : gt + 1;
      continue;
    }
    const closing = next === "/";
    const nameStart = lt + (closing ? 2 : 1);
    if (!isAlpha(html[nameStart])) {
      i = lt + 1;
      continue;
    }
    let nameEnd = nameStart;
    while (nameEnd < n && !isWs(html[nameEnd]) && html[nameEnd] !== "/" && html[nameEnd] !== ">") nameEnd += 1;
    const name = html.slice(nameStart, nameEnd).toLowerCase();
    const read = readTag(html, nameEnd);
    if (read.end < 0) break;
    tags.push({ name, closing, attrs: read.attrs, start: lt, end: read.end });
    i = read.end;
    if (name === "svg" || name === "math") {
      if (closing) {
        const at = foreignOpen.lastIndexOf(name);
        if (at >= 0) foreignOpen.length = at;
      } else if (html[read.end - 2] !== "/") {
        // `<svg/>` is self-closing in foreign content and opens nothing.
        foreignOpen.push(name);
      }
      continue;
    }
    if (closing) continue;
    if (!RAW_TEXT.has(name) && !OPAQUE.has(name)) continue;

    if (foreignOpen.length > 0) {
      unreadable.push({
        where: `<${name}>`,
        detail: `A ${name} element sits inside inline SVG or MathML, where its body may be markup rather than text. The renderer emits none there.`,
      });
    }
    if (OPAQUE_REFUSED.has(name)) {
      unreadable.push({ where: `<${name}>`, detail: `A ${name} element, whose body a browser without scripts or a legacy parser reads differently. The renderer emits none.` });
    }
    let closeStart = n;
    let closeEnd = n;
    if (name !== "plaintext") {
      const close = new RegExp(`</${name}[\\t\\n\\f\\r />]`, "gi");
      close.lastIndex = read.end;
      const m = close.exec(html);
      if (m) {
        closeStart = m.index;
        const tail = readTag(html, m.index + 2 + name.length);
        closeEnd = tail.end < 0 ? n : tail.end;
        tags.push({ name, closing: true, attrs: tail.attrs, start: closeStart, end: closeEnd });
      }
    }
    if (closeStart === n && name !== "plaintext") {
      unreadable.push({ where: `<${name}>`, detail: `A ${name} element is never closed, so everything after it is its body.` });
    }
    if (RAW_TEXT.has(name)) raw.push({ name: name as RawText["name"], attrs: read.attrs, body: html.slice(read.end, closeStart) });
    i = closeEnd;
  }
  return { tags, raw, unreadable };
}

/* -------------------------------------------------------------------------- */
/* URLs                                                                       */
/* -------------------------------------------------------------------------- */

function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:" ? u.origin : null;
  } catch {
    return null;
  }
}

/**
 * Why a URL in an image position is not on our origin, or null when it is.
 * Tabs and newlines are dropped and backslashes read as slashes, the way a
 * browser reads them, so `/\images.pexels.com/x` is caught as the
 * protocol-relative URL it is.
 */
export function offOriginReason(raw: string, ownOrigin: string | null): string | null {
  const v = raw.replace(/[\t\n\r]/g, "").trim().replace(/\\/g, "/");
  if (v.length === 0) return null;
  if (v.startsWith("//")) {
    const origin = originOf(`https:${v}`);
    return origin && ownOrigin && origin === ownOrigin ? null : `protocol-relative URL to another host (${v.slice(2).split(/[/?#]/)[0]})`;
  }
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(v);
  if (!scheme) return null;
  const s = scheme[1]!.toLowerCase();
  if (s !== "http" && s !== "https") return `a ${s}: URL is not a path on our origin`;
  const origin = originOf(v);
  if (!origin) return "an unparseable absolute URL";
  if (ownOrigin && origin === ownOrigin) return null;
  return `third-party host ${new URL(v).host}`;
}

/** The URLs of a srcset, per the candidate grammar: a URL, then descriptors to the next comma. */
export function srcsetUrls(srcset: string): string[] {
  const urls: string[] = [];
  let i = 0;
  const n = srcset.length;
  while (i < n) {
    while (i < n && /[\s,]/.test(srcset[i]!)) i += 1;
    if (i >= n) break;
    let j = i;
    while (j < n && !/\s/.test(srcset[j]!)) j += 1;
    let url = srcset.slice(i, j);
    if (url.endsWith(",")) {
      url = url.replace(/,+$/, "");
      urls.push(url);
      i = j;
      continue;
    }
    urls.push(url);
    let depth = 0;
    while (j < n) {
      const c = srcset[j]!;
      if (c === "(") depth += 1;
      else if (c === ")") depth = Math.max(0, depth - 1);
      else if (c === "," && depth === 0) break;
      j += 1;
    }
    i = j + 1;
  }
  return urls.filter((u) => u.length > 0);
}

/** CSS with comments dropped and escapes decoded, the way the CSS tokenizer reads it. */
function cleanCss(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex: string) => {
    const n = parseInt(hex, 16);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : "�";
  });
}

/** Every URL a piece of CSS may load: `url()`, bare strings in `image-set()`, and `@import`. */
export function cssUrls(css: string): string[] {
  return cssLoads(css).map((l) => l.url);
}

export type CssLoadKind = "import" | "font-face" | "url";

/**
 * Every URL a piece of CSS may load, with what loads it: an `@import` (by
 * string or `url()`), a `url()` inside an `@font-face` rule, or any other
 * `url()` or `image-set()` string, which is an image position under S2.
 */
export function cssLoads(css: string): { url: string; kind: CssLoadKind }[] {
  const clean = cleanCss(css);
  const ranges = (re: RegExp) => [...clean.matchAll(re)].map((m) => [m.index!, m.index! + m[0].length] as const);
  const imports = ranges(/@import\b[^;]*;?/gi);
  const faces = ranges(/@font-face\s*\{[^}]*\}?/gi);
  const kindAt = (at: number): CssLoadKind =>
    imports.some(([a, b]) => a <= at && at < b) ? "import" : faces.some(([a, b]) => a <= at && at < b) ? "font-face" : "url";
  const out: { url: string; kind: CssLoadKind }[] = [];
  for (const m of clean.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)) out.push({ url: (m[1] ?? m[2] ?? m[3] ?? "").trim(), kind: kindAt(m.index!) });
  for (const m of clean.matchAll(/image-set\(([^)]*)\)/gi)) {
    for (const s of m[1]!.matchAll(/"([^"]*)"|'([^']*)'/g)) out.push({ url: s[1] ?? s[2] ?? "", kind: kindAt(m.index!) });
  }
  for (const m of clean.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) out.push({ url: m[1] ?? m[2] ?? "", kind: "import" });
  return out;
}

/** Link rels that name a destination and fetch nothing on load. Any other rel token makes a link a load position (INV-30 B5). */
const NAVIGATION_RELS = new Set([
  "alternate",
  "author",
  "bookmark",
  "canonical",
  "external",
  "help",
  "license",
  "me",
  "next",
  "nofollow",
  "noopener",
  "noreferrer",
  "opener",
  "prev",
  "privacy-policy",
  "search",
  "shortlink",
  "tag",
  "terms-of-service",
]);

interface LoadRef {
  readonly url: string;
  readonly where: string;
}

/**
 * INV-30 B5's load positions, other than S2's image positions. A tag S2
 * already reads (an icon or image preload link) is left to S2, so one URL is
 * one finding.
 */
function loadRefs(tags: readonly Tag[], raw: readonly RawText[], imageTags: ReadonlySet<Tag>): LoadRef[] {
  const refs: LoadRef[] = [];
  const add = (url: string | undefined, where: string) => {
    if (url !== undefined) refs.push({ url, where });
  };
  for (const tag of tags) {
    if (tag.closing) continue;
    const a = tag.attrs;
    switch (tag.name) {
      case "link": {
        if (imageTags.has(tag)) break;
        const rel = (a.get("rel") ?? "").toLowerCase().split(/[\t\n\f\r ]+/).filter(Boolean);
        if (rel.some((r) => !NAVIGATION_RELS.has(r))) add(a.get("href"), `<link rel=${rel.join(" ")}>`);
        break;
      }
      case "script":
      case "iframe":
      case "frame":
      case "video":
      case "audio":
      case "track":
        add(a.get("src"), `<${tag.name} src>`);
        break;
      case "base":
        add(a.get("href"), "<base href>");
        break;
      default:
        break;
    }
    const style = a.get("style");
    if (style) for (const l of cssLoads(style)) if (l.kind !== "url") add(l.url, `<${tag.name} style> ${l.kind === "import" ? "@import" : "@font-face url()"}`);
  }
  for (const r of raw) {
    if (r.name === "style") for (const l of cssLoads(r.body)) if (l.kind !== "url") add(l.url, `<style> ${l.kind === "import" ? "@import" : "@font-face url()"}`);
  }
  return refs;
}

const SCRIPT_URL_ATTRS = new Set(["href", "src", "action", "formaction", "xlink:href", "data"]);

/** M1: no script but JSON-LD data, and nothing that runs from an attribute. */
function scriptFindings(page: RenderedPage, tags: readonly Tag[], raw: readonly RawText[], block: (rule: string, where: string, detail: string) => void): void {
  for (const r of raw) {
    if (r.name !== "script") continue;
    const type = (r.attrs.get("type") ?? "").trim().toLowerCase();
    if (type !== "application/ld+json") {
      block("M1 script-not-jsonld", `${page.path} <script type=${type || "(none)"}>`, "A page carries a script that is not JSON-LD data. A generated page runs no script.");
      continue;
    }
    if (r.body.includes("<")) {
      const what = /<\/script/i.test(r.body) ? "`</script`" : r.body.includes("<!--") ? "`<!--`" : "a raw `<`";
      block(
        "M1 jsonld-markup",
        `${page.path} <script type=application/ld+json>`,
        `JSON-LD text contains ${what}, which can end or hold open the script early. The renderer writes \\u003c.`,
      );
    }
  }
  for (const tag of tags) {
    if (tag.closing) continue;
    for (const [attr, value] of tag.attrs) {
      if (/^on[a-z]/.test(attr)) {
        block("M1 inline-handler", `${page.path} <${tag.name} ${attr.slice(0, 40)}>`, "An inline event handler is script. A generated page runs no script.");
      } else if (SCRIPT_URL_ATTRS.has(attr) && /^(?:javascript|vbscript):/i.test(value.replace(/[\t\n\r]/g, "").replace(/^[\u0000- ]+/, ""))) {
        block("M1 script-url", `${page.path} <${tag.name} ${attr}>`, "A script URL is script. A generated page runs no script.");
      }
    }
    if (tag.name === "iframe" && tag.attrs.has("srcdoc")) {
      block("INV-30 B5 third-party-load", `${page.path} <iframe srcdoc>`, "An iframe srcdoc is a document the gate does not read. The renderer emits none.");
    }
  }
}

interface ImageRef {
  readonly url: string;
  readonly where: string;
  readonly tag?: Tag;
}

const IMAGE_META = new Set(["og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"]);
const ITEMPROP_IMAGE = new Set(["image", "logo", "photo", "thumbnailurl", "contenturl", "primaryimageofpage"]);

/** The share-image key a meta tag carries, reading `property`, `name` and microdata `itemprop` alike, or null. */
function shareImageKey(tag: Tag): string | null {
  for (const attr of ["property", "name"]) {
    const key = (tag.attrs.get(attr) ?? "").toLowerCase().trim();
    if (IMAGE_META.has(key)) return key;
  }
  const itemprop = (tag.attrs.get("itemprop") ?? "").toLowerCase().trim();
  return ITEMPROP_IMAGE.has(itemprop) ? `itemprop ${itemprop}` : null;
}

function imageRefs(tags: readonly Tag[], raw: readonly RawText[]): ImageRef[] {
  const refs: ImageRef[] = [];
  const add = (url: string | undefined, where: string, tag?: Tag) => {
    if (url !== undefined) refs.push({ url, where, ...(tag ? { tag } : {}) });
  };
  for (const tag of tags) {
    if (tag.closing) continue;
    const a = tag.attrs;
    const srcset = (name: string) => {
      const v = a.get(name);
      if (v !== undefined) for (const u of srcsetUrls(v)) add(u, `<${tag.name} ${name}>`, tag);
    };
    switch (tag.name) {
      case "img":
        add(a.get("src"), "<img src>", tag);
        srcset("srcset");
        break;
      case "source":
        add(a.get("src"), "<source src>", tag);
        srcset("srcset");
        break;
      case "input":
        if ((a.get("type") ?? "").toLowerCase() === "image") add(a.get("src"), "<input type=image src>", tag);
        break;
      case "image":
      case "feimage":
        add(a.get("href"), `<${tag.name} href>`, tag);
        add(a.get("xlink:href"), `<${tag.name} xlink:href>`, tag);
        break;
      case "video":
        add(a.get("poster"), "<video poster>", tag);
        break;
      case "object":
        add(a.get("data"), "<object data>", tag);
        break;
      case "embed":
        add(a.get("src"), "<embed src>", tag);
        break;
      case "link": {
        const rel = (a.get("rel") ?? "").toLowerCase().split(/\s+/);
        const as = (a.get("as") ?? "").toLowerCase();
        if (rel.some((r) => r === "icon" || r === "apple-touch-icon" || r === "mask-icon" || r === "image_src") || (rel.includes("preload") && as === "image")) {
          add(a.get("href"), `<link rel=${a.get("rel")}>`, tag);
        }
        srcset("imagesrcset");
        break;
      }
      case "meta": {
        const key = shareImageKey(tag);
        if (key) add(a.get("content"), `<meta ${key}>`, tag);
        break;
      }
      default:
        break;
    }
    if (a.has("background")) add(a.get("background"), `<${tag.name} background>`, tag);
    const style = a.get("style");
    if (style) for (const l of cssLoads(style)) if (l.kind === "url") add(l.url, `<${tag.name} style> url()`, tag);
  }
  for (const r of raw) {
    if (r.name === "style") for (const l of cssLoads(r.body)) if (l.kind === "url") add(l.url, "<style> url()");
  }
  return refs;
}

/* -------------------------------------------------------------------------- */
/* Stock references                                                           */
/* -------------------------------------------------------------------------- */

function stockPaths(stock: readonly StockImage[]): Map<string, StockImage> {
  const map = new Map<string, StockImage>();
  for (const image of stock) {
    for (const format of ["avif", "webp"] as const) {
      for (const w of STOCK_VARIANT_WIDTHS) map.set(image.variants[format][w], image);
    }
  }
  return map;
}

function pathOnly(url: string): string {
  const v = url.trim().replace(/\\/g, "/");
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(v) || v.startsWith("//")) {
    try {
      return new URL(v.startsWith("//") ? `https:${v}` : v).pathname;
    } catch {
      return v;
    }
  }
  return v.split(/[?#]/)[0] ?? v;
}

/** True when a URL or string is stock: a placed stock variant, a stock media id's path, or anything naming Pexels. */
function isStockReference(value: string, paths: ReadonlyMap<string, StockImage>, stock: readonly StockImage[]): boolean {
  if (/pexels/i.test(value)) return true;
  const path = pathOnly(value);
  if (paths.has(path)) return true;
  return stock.some((s) => path.startsWith(`${MEDIA_ROUTE}/${s.mediaId}/`) || value.includes(`${MEDIA_ROUTE}/${s.mediaId}/`));
}

const JSONLD_IMAGE_KEYS = new Set(["image", "logo", "photo", "thumbnailurl", "contenturl", "primaryimageofpage"]);

function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(strings);
  if (value && typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap(strings);
  return [];
}

function jsonLdImageValues(value: unknown, out: string[] = []): string[] {
  if (Array.isArray(value)) {
    for (const v of value) jsonLdImageValues(v, out);
  } else if (value && typeof value === "object") {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (JSONLD_IMAGE_KEYS.has(key.toLowerCase())) out.push(...strings(v));
      jsonLdImageValues(v, out);
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Elements                                                                   */
/* -------------------------------------------------------------------------- */

interface Element {
  readonly tag: Tag;
  readonly closeStart: number;
  readonly closeEnd: number;
}

/** Open and close pairs for non-void elements, by a stack. The renderer's output is well formed; a stray close is ignored. */
function elements(tags: readonly Tag[]): Element[] {
  const out: Element[] = [];
  const stack: Tag[] = [];
  for (const tag of tags) {
    if (VOID.has(tag.name)) continue;
    if (!tag.closing) {
      stack.push(tag);
      continue;
    }
    for (let k = stack.length - 1; k >= 0; k -= 1) {
      if (stack[k]!.name === tag.name) {
        const open = stack[k]!;
        stack.length = k;
        out.push({ tag: open, closeStart: tag.start, closeEnd: tag.end });
        break;
      }
    }
  }
  return out;
}

const hasClass = (tag: Tag, cls: string) => (tag.attrs.get("class") ?? "").split(/\s+/).includes(cls);

function sectionKindOf(tag: Tag): string {
  const cls = (tag.attrs.get("class") ?? "").split(/\s+/);
  const k = cls.find((c) => c.startsWith("k-"));
  if (k) return k.slice(2);
  if (cls.includes("hero")) return "hero";
  if (cls.includes("trustbar")) return "trust_bar";
  return tag.attrs.get("id") ?? "unknown";
}

/* -------------------------------------------------------------------------- */
/* Media references: stock or an approved owner photo, nothing else            */
/* -------------------------------------------------------------------------- */

/**
 * Text as a browser, a server or a JSON parser would read a path in it: JSON's
 * `\uXXXX` escapes, backslashes as slashes (so `\/` is `//`, which the id
 * pattern allows), and single-byte percent escapes, so `%5Fmedia` and
 * `_media%2F` are not a way around the match.
 */
function pathText(text: string): string {
  return text
    .replace(/\\u([0-9a-fA-F]{4})/g, (_m, hex: string) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/\\/g, "/")
    .replace(/%([0-9a-fA-F]{2})/g, (m, hex: string) => {
      const c = parseInt(hex, 16);
      return c < 0x80 ? String.fromCharCode(c) : m;
    });
}

/**
 * A `_media` path segment and the id after it, anywhere in a string: root
 * relative, absolute, protocol relative or bare relative (`_media/<id>/...`,
 * `./_media`, `../_media`), which is stricter than resolving against the page,
 * because a bare path resolves to `/_media` on a top-level page. Case folded.
 */
const MEDIA_SEGMENT = /(?<![A-Za-z0-9])_media\/+([^/?#\s"'(),<>]*)/gi;

export function mediaIdsInText(text: string): string[] {
  const out = new Set<string>();
  for (const m of pathText(text).matchAll(MEDIA_SEGMENT)) out.add(m[1] ?? "");
  return [...out];
}

type MediaHitKind = "picture" | "share" | "jsonld" | "other";

interface MediaHit {
  readonly id: string;
  readonly kind: MediaHitKind;
  readonly where: string;
  /** For a picture hit: the URL as written, and its tag. */
  readonly url?: string;
  readonly tag?: Tag;
}

/**
 * Every media id a page names. The S2 scanner's image positions first, so a
 * finding names the position it came from; then every other attribute value,
 * style elements and script bodies, so a position the scanner does not name
 * still cannot carry an id past the gate. JSON-LD is parsed, never read raw.
 *
 * A hit is a `picture` hit only when it is an `img` src or srcset, or a
 * `source` srcset: the only places the renderer draws an owner photo.
 */
function mediaHits(html: string, tags: readonly Tag[], raw: readonly RawText[], refs: readonly ImageRef[]): MediaHit[] {
  const hits: MediaHit[] = [];
  const seen = new Set<string>();
  const add = (hit: MediaHit) => {
    const key = `${hit.id}\u0000${hit.kind}\u0000${hit.where}\u0000${hit.url ?? ""}\u0000${hit.tag?.start ?? -1}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push(hit);
  };
  const isPictureAttr = (tag: Tag, attr: string) =>
    (tag.name === "img" && (attr === "src" || attr === "srcset")) || (tag.name === "source" && attr === "srcset");

  // The S2 scanner's image positions.
  for (const ref of refs) {
    const tag = ref.tag;
    const attr = /^<[^\s>]+ ([^\s>]+)>$/.exec(ref.where)?.[1] ?? "";
    for (const id of mediaIdsInText(ref.url)) {
      if (tag && isPictureAttr(tag, attr)) add({ id, kind: "picture", where: ref.where, url: ref.url, tag });
      else add({ id, kind: tag?.name === "meta" ? "share" : "other", where: ref.where, ...(tag ? { tag } : {}) });
    }
  }

  // Everything any tag carries, so a position the scanner does not name
  // cannot carry an id past the gate. A picture hit found twice is one hit.
  for (const tag of tags) {
    if (tag.closing) continue;
    const share = tag.name === "meta" ? shareImageKey(tag) : null;
    for (const [attr, value] of tag.attrs) {
      const where = `<${tag.name} ${attr}>`;
      const pictureIds = new Set<string>();
      if (isPictureAttr(tag, attr)) {
        for (const url of attr === "src" ? [value] : srcsetUrls(value)) {
          for (const id of mediaIdsInText(url)) {
            pictureIds.add(id);
            add({ id, kind: "picture", where, url, tag });
          }
        }
      }
      const found = new Set(mediaIdsInText(value));
      if (attr === "style") for (const u of cssUrls(value)) for (const id of mediaIdsInText(u)) found.add(id);
      for (const id of found) {
        if (pictureIds.has(id)) continue;
        if (share && attr === "content") add({ id, kind: "share", where: `<meta ${share}>`, tag });
        else add({ id, kind: "other", where, tag });
      }
    }
  }

  // Comments: not loaded, but shipped, so a withdrawn id never rides along in one.
  for (const m of html.matchAll(/<!--[\s\S]*?-->/g)) for (const id of mediaIdsInText(m[0])) add({ id, kind: "other", where: "<!-- comment -->" });

  // Style elements and scripts. JSON-LD parsed.
  for (const r of raw) {
    if (r.name === "style") {
      const found = new Set(mediaIdsInText(r.body));
      for (const u of cssUrls(r.body)) for (const id of mediaIdsInText(u)) found.add(id);
      for (const id of found) add({ id, kind: "other", where: "<style>" });
      continue;
    }
    if ((r.attrs.get("type") ?? "").toLowerCase().trim() === "application/ld+json") {
      let values: string[];
      try {
        const parsed: unknown = JSON.parse(r.body);
        const keys = (v: unknown): string[] =>
          Array.isArray(v) ? v.flatMap(keys) : v && typeof v === "object" ? Object.entries(v as Record<string, unknown>).flatMap(([k, x]) => [k, ...keys(x)]) : [];
        values = [...strings(parsed), ...keys(parsed)];
      } catch {
        // Already a blocker (`jsonld unparseable`); its ids are still named.
        values = [r.body];
      }
      for (const v of values) for (const id of mediaIdsInText(v)) add({ id, kind: "jsonld", where: "<script type=application/ld+json>" });
      continue;
    }
    for (const id of mediaIdsInText(r.body)) add({ id, kind: "other", where: "<script>" });
  }
  return hits;
}

type OwnerPositionName = "hero" | "before" | "after" | "team" | "place" | "work" | "town";

/** Decision 7's position a container element is, from the renderer's own markup, or null. */
function ownerPositionOf(tag: Tag): OwnerPositionName | null {
  const cls = new Set((tag.attrs.get("class") ?? "").split(/\s+/).filter(Boolean));
  if (tag.name === "div" && cls.has("visual") && cls.has("photo")) return "hero";
  if (tag.name === "div" && cls.has("shot") && cls.has("photo")) {
    if (cls.has("before") && !cls.has("after")) return "before";
    if (cls.has("after") && !cls.has("before")) return "after";
    return null;
  }
  if (tag.name === "figure" && cls.has("ownershot")) {
    const named = ["crewshot", "placeshot", "workshot", "townshot"].filter((c) => cls.has(c));
    if (named.length !== 1) return null;
    if (named[0] === "crewshot") return "team";
    if (named[0] === "placeshot") return "place";
    /* Issue #196: the direction themes' two positions. */
    if (named[0] === "workshot") return "work";
    return "town";
  }
  return null;
}

/** The kinds a position takes, and the section kinds it may sit in, for this pack. */
function positionRule(pack: PackId, position: OwnerPositionName): { kinds: readonly SlotKind[]; sections: readonly string[] } {
  const p = OWNER_POSITIONS[pack];
  switch (position) {
    case "hero":
      return { kinds: p.hero, sections: ["hero"] };
    case "before":
      return { kinds: ["job_before"], sections: ["gallery"] };
    case "after":
      return { kinds: ["job_after"], sections: ["gallery"] };
    case "team":
      return { kinds: p.team.kinds, sections: p.team.in };
    case "place":
      return { kinds: p.place.kinds, sections: p.place.in };
    case "work":
      return DIRECTION_WORK;
    case "town":
      return DIRECTION_TOWN;
  }
}

interface OwnerEntry {
  readonly kind: SlotKind;
  readonly photo: OwnerPhotoRender;
  /** Why the renderer would refuse it, or null. A refused photo is never drawn. */
  readonly problem: string | null;
  readonly listed: ReadonlySet<string>;
}

function ownerEntries(map: OwnerPhotoMap): Map<string, OwnerEntry> {
  const out = new Map<string, OwnerEntry>();
  for (const [kind, photo] of Object.entries(map) as [SlotKind, OwnerPhotoRender][]) {
    if (!photo) continue;
    const listed = new Set<string>();
    for (const format of OWNER_VARIANT_FORMATS) for (const path of Object.values(photo.variants?.[format] ?? {})) if (typeof path === "string") listed.add(path);
    const entry: OwnerEntry = { kind, photo, problem: ownerPhotoProblem(photo, kind), listed };
    // One photo under two kinds: keep the one the renderer would draw.
    const prior = out.get(photo.mediaId);
    if (!prior || (prior.problem !== null && entry.problem === null)) out.set(photo.mediaId, entry);
  }
  return out;
}

/** The pathname a URL in a page at `pagePath` loads, bare relative paths resolved against the page. */
function resolvedPath(url: string, pagePath: string): string {
  const base = `https://gate.invalid${pagePath.startsWith("/") ? pagePath : `/${pagePath}`}`;
  try {
    return new URL(url.trim(), base).pathname;
  } catch {
    return url;
  }
}

function mediaFindings(
  page: RenderedPage,
  tags: readonly Tag[],
  raw: readonly RawText[],
  els: readonly Element[],
  refs: readonly ImageRef[],
  stockIds: ReadonlySet<string>,
  owners: ReadonlyMap<string, OwnerEntry>,
  pack: PackId | undefined,
  block: (rule: string, where: string, detail: string) => void,
): void {
  const inside = (outer: Element, at: number) => outer.tag.end <= at && at < outer.closeStart;
  const innermost = (at: number, test: (e: Element) => boolean) =>
    els.filter((e) => test(e) && inside(e, at)).sort((a, b) => b.tag.start - a.tag.start)[0];
  const drawnAt = new Map<string, Set<number>>();
  const pairs = new Map<number, Set<"before" | "after">>();

  for (const hit of mediaHits(page.html, tags, raw, refs)) {
    const at = `${page.path} ${hit.where}`;
    if (stockIds.has(hit.id)) continue;
    const owner = owners.get(hit.id);
    if (!owner) {
      block(
        "ADR-0019 image-unresolved",
        at,
        `Names /_media/${hit.id.slice(0, 64)}/, which is neither placed stock nor an approved owner photo of this tenant. Nothing renders that an approved, licensed media row does not back.`,
      );
      continue;
    }
    if (hit.kind === "share") {
      block("INV-14 owner-photo-share-image", at, "An owner photo is the page's share image. The consent covers the site and its preview, nowhere else.");
      continue;
    }
    if (hit.kind === "jsonld") {
      block("INV-14 owner-photo-in-jsonld", at, "An owner photo is in structured data, which search engines copy elsewhere. The consent covers the site and its preview.");
      continue;
    }
    if (hit.kind !== "picture" || !hit.tag || hit.url === undefined) {
      block("ADR-0019 owner-photo-position", at, "An owner photo is named outside the picture the renderer draws at its position. It appears there and nowhere else.");
      continue;
    }
    const tag = hit.tag;
    if (owner.problem) {
      block("ADR-0019 owner-photo-refused", at, `An owner photo the renderer refuses is drawn: ${owner.problem}.`);
    }
    if (!owner.listed.has(resolvedPath(hit.url, page.path))) {
      block("ADR-0019 owner-variant-unlisted", at, `Loads ${hit.url.slice(0, 120)}, a variant this photo's approval did not make.`);
    }
    if (tag.name === "img" && tag.attrs.get("alt") !== owner.photo.alt) {
      block("ADR-0019 owner-alt-mismatch", at, "An owner photo's alt is not its media row's alt text (template plus display name, never a model).");
    }
    if (tag.name === "source") {
      const picture = innermost(tag.start, (e) => e.tag.name === "picture");
      const img = picture ? tags.find((t) => !t.closing && t.name === "img" && inside(picture, t.start)) : undefined;
      if (!img || !mediaIdsInText(img.attrs.get("src") ?? "").includes(hit.id)) {
        block("ADR-0019 owner-photo-position", at, "An owner photo's source sits in no picture whose img is the same photo, so its alt is not the photo's.");
      }
    }
    const container = innermost(tag.start, (e) => ownerPositionOf(e.tag) !== null);
    if (!container) {
      block("ADR-0019 owner-photo-position", at, "An owner photo is drawn outside every owner position (hero, before, after, team, place, work, town).");
      continue;
    }
    const position = ownerPositionOf(container.tag)!;
    if (!pack) {
      block("ADR-0019 owner-photo-position", at, "No pack was given, so decision 7's position map cannot place this owner photo.");
    } else {
      const rule = positionRule(pack, position);
      const section = innermost(tag.start, (e) => e.tag.name === "section");
      const sectionKind = section ? sectionKindOf(section.tag) : "nothing";
      if (!rule.kinds.includes(owner.kind)) {
        block(
          "ADR-0019 owner-photo-wrong-position",
          at,
          `A ${owner.kind} photo is drawn at the ${position} position, which takes ${rule.kinds.join(", ")} for this pack. A photo is shown as what it was asked for.`,
        );
      } else if (!rule.sections.includes(sectionKind)) {
        block("ADR-0019 owner-photo-wrong-position", at, `The ${position} position sits in a ${sectionKind} section, where decision 7's map draws none.`);
      }
    }
    const starts = drawnAt.get(hit.id) ?? new Set<number>();
    starts.add(container.tag.start);
    drawnAt.set(hit.id, starts);
    if (position === "before" || position === "after") {
      const pair = innermost(container.tag.start, (e) => e.tag.name === "div" && (e.tag.attrs.get("class") ?? "").split(/\s+/).includes("pair"));
      const key = pair ? pair.tag.start : -1 - container.tag.start;
      const halves = pairs.get(key) ?? new Set();
      halves.add(position);
      pairs.set(key, halves);
    }
  }

  for (const [id, starts] of drawnAt) {
    if (starts.size > 1) block("ADR-0019 owner-photo-twice", `${page.path} ${id}`, `One owner photo is drawn at ${starts.size} positions on one page. It renders once per page.`);
  }
  for (const halves of pairs.values()) {
    if (halves.size !== 2) block("ADR-0019 owner-half-pair", `${page.path} gallery`, "Half a before and after pair renders. Half a pair is not proof, so it never renders.");
  }
}

/* -------------------------------------------------------------------------- */
/* KK7-F1: a free offer's terms beside the free action                         */
/* -------------------------------------------------------------------------- */

/** An element's text as a reader sees it: tags as breaks, entities decoded, whitespace folded. */
function visibleText(html: string, el: Element): string {
  return decodeEntities(html.slice(el.tag.end, el.closeStart).replace(/<[^>]*>/g, "\n"))
    .replace(/[ \t\f\r]+/g, " ")
    .replace(/\s*\n\s*/g, "\n")
    .trim();
}

/**
 * 16 CFR 251.1(c), KK7-F1, on the served bytes. When the record carries the
 * pack's free offer with terms (`drawnFreeOffer`):
 * - every link whose text is the free label is followed directly, with only
 *   whitespace between, by a `p.offer-terms` whose text is the terms on
 *   record, verbatim (`offer-terms-missing`);
 * - every `p.offer-terms` is one of those (`offer-terms-unplaced`), so terms
 *   never sit beside another action, and a page drawing terms gated with no
 *   record fails closed;
 * - every `section` whose text names that offer ("free estimates") holds a
 *   placed terms element (`offer-without-terms`), so a band the renderer draws
 *   without its actions cannot name the offer bare.
 */
function offerTermsFindings(
  page: RenderedPage,
  tags: readonly Tag[],
  els: readonly Element[],
  ctx: RenderedGateContext,
  block: (rule: string, where: string, detail: string) => void,
): void {
  const offer = ctx.facts ? drawnFreeOffer(ctx.pack, ctx.facts) : null;
  const termsEls = els.filter((e) => e.tag.name === "p" && hasClass(e.tag, "offer-terms"));
  const placed = new Set<number>();
  if (offer) {
    for (const link of els) {
      if (link.tag.name !== "a" || !sameActionLabel(visibleText(page.html, link), offer.label)) continue;
      const next = tags.find((t) => t.start >= link.closeEnd);
      const between = next ? page.html.slice(link.closeEnd, next.start) : "";
      const terms = next && between.trim() === "" ? termsEls.find((e) => e.tag === next) : undefined;
      if (terms && visibleText(page.html, terms) === offer.terms) {
        placed.add(terms.tag.start);
        continue;
      }
      block(
        "KK7-F1 offer-terms-missing",
        `${page.path} action "${offer.label}"`,
        `The free action is not directly followed by its terms on record ("${offer.terms}"), verbatim, in an offer-terms element. 16 CFR 251.1(c): the conditions sit at the outset of the offer.`,
      );
    }
  }
  for (const e of termsEls) {
    if (placed.has(e.tag.start)) continue;
    block(
      "KK7-F1 offer-terms-unplaced",
      `${page.path} offer-terms`,
      offer
        ? `An offer-terms element ("${visibleText(page.html, e).slice(0, 120)}") does not directly follow a "${offer.label}" action with the terms on record.`
        : ctx.facts
          ? "An offer-terms element renders, but the record carries no free offer with terms for this pack's free action."
          : "An offer-terms element renders, but the gate was given no record (facts and pack) to check its terms against. It fails closed.",
    );
  }
  if (!offer || !ctx.facts) return;
  const withoutOffers: BusinessFacts = { ...ctx.facts, freeOffers: [] };
  for (const section of els.filter((e) => e.tag.name === "section")) {
    const named = unsupportedOffers(visibleText(page.html, section), withoutOffers).some(
      (h) => h.claim === "free_offer" && freeOfferKind(h.match) === offer.kind,
    );
    if (!named) continue;
    const inside = [...placed].some((at) => section.tag.end <= at && at < section.closeStart);
    if (!inside) {
      block(
        "KK7-F1 offer-without-terms",
        `${page.path} section ${sectionKindOf(section.tag)}`,
        `The section names the free offer but draws no terms on record ("${offer.terms}") in it. 16 CFR 251.1(c): the conditions sit with the offer.`,
      );
    }
  }
}

/* -------------------------------------------------------------------------- */
/* ADR-0028: the lead form                                                    */
/* -------------------------------------------------------------------------- */

/** The control a field spec draws, as the tag and type the markup must carry. */
function controlMatches(tag: Tag, control: LeadForm["fields"][number]["control"]): boolean {
  if (control === "textarea") return tag.name === "textarea";
  return tag.name === "input" && (tag.attrs.get("type") ?? "text").toLowerCase() === control;
}

/**
 * ADR-0028 and compliance ruling ll1 (LF4, LF5, LF9), active only when a page
 * draws a `<form>`:
 * - `form-not-allowed`: a form that is not the lead form, a form on a pack or
 *   practice area with none (medical_dental, held professional intake), or a
 *   form when the gate was given no pack, so it cannot check one;
 * - `form-placement`: only where `leadFormGoesHere` (src/lib/schemas/lead.ts)
 *   allows, the same function the renderer draws by; `form-count`: one per
 *   page;
 * - `form-action`: stored, the exact sentinel opening (no `action`, the
 *   fieldset disabled); live, a POST to `/_lead` on the page's own host;
 * - `form-fields`: exactly the pack's fields, each its own control, length,
 *   required flag and a label naming it, and no other control;
 * - `form-honeypot`: the off-screen trap; `form-token`: none stored, exactly
 *   one hidden token live;
 * - `form-consent`: the consent line's element directly above the button;
 *   `form-button`: one button reading the pack's label.
 */
function leadFormFindings(
  page: RenderedPage,
  sitePaths: readonly string[],
  tags: readonly Tag[],
  els: readonly Element[],
  ctx: RenderedGateContext,
  ownOrigin: string | null,
  block: (rule: string, where: string, detail: string) => void,
): void {
  const forms = els.filter((e) => e.tag.name === "form");
  if (forms.length === 0) return;
  const expected = ctx.pack ? leadFormFor(ctx.pack, ctx.facts?.practiceArea ? { practiceArea: ctx.facts.practiceArea } : {}) : null;
  const live = ctx.leadFormState === "live";
  const sections = els.filter((e) => e.tag.name === "section").sort((a, b) => a.tag.start - b.tag.start);
  const leadForms = forms.filter((f) => f.tag.attrs.has(LEAD_FORM_ATTR));
  if (leadForms.length > 1) block("ADR-0028 form-count", page.path, `${leadForms.length} lead forms on one page. One at most.`);
  for (const form of forms) {
    const where = `${page.path} <form>`;
    if (!form.tag.attrs.has(LEAD_FORM_ATTR) || expected === null) {
      block(
        "ADR-0028 form-not-allowed",
        where,
        !form.tag.attrs.has(LEAD_FORM_ATTR)
          ? "A form that is not the site's lead form. A generated page carries no other form."
          : ctx.pack
            ? "This pack, or this practice area, draws no lead form (LF4). It renders none in any state."
            : "A lead form renders, but the gate was given no pack to check it against. It fails closed.",
      );
      continue;
    }

    // Placement.
    const inside = (outer: Element, at: number) => outer.tag.end <= at && at < outer.closeStart;
    const section = sections.filter((s) => inside(s, form.tag.start)).pop();
    const lastSection = sections.filter((s) => !sections.some((o) => o !== s && inside(o, s.tag.start))).pop();
    const placed =
      section !== undefined &&
      leadFormGoesHere(expected, sitePaths, {
        path: page.path,
        sectionKind: sectionKindOf(section.tag),
        isLastSection: lastSection !== undefined && section === lastSection,
      });
    if (!placed) {
      block(
        "ADR-0028 form-placement",
        where,
        `The lead form renders where this pack places none. It goes in ${expected.placements.map((p) => (p === "contact" ? "the contact page's contact band (the home page's, on a site with no contact page)" : "the home page's closing cta band")).join(" or ")}.`,
      );
    }

    const within = tags.filter((t) => !t.closing && inside(form, t.start));
    const withinEls = els.filter((e) => inside(form, e.tag.start));

    // Action and state. Stored: the exact sentinel opening (no action, the
    // fieldset disabled, no token), so the serve switch can find it. Live:
    // a POST to /_lead on this host, carrying one hidden token.
    const action = form.tag.attrs.get("action");
    const fieldset = withinEls.find((e) => e.tag.name === "fieldset");
    const named = (n: string) => within.filter((t) => (t.name === "input" || t.name === "textarea" || t.name === "select") && t.attrs.get("name") === n);
    const tokens = named(LEAD_TOKEN_FIELD);
    if (live) {
      const method = (form.tag.attrs.get("method") ?? "get").toLowerCase();
      const resolved = action === undefined ? null : action.startsWith("/") && !action.startsWith("//") ? action : ownOrigin && originOf(action) === ownOrigin ? action.slice(ownOrigin.length) : null;
      if (resolved !== LEAD_PATH || method !== "post" || form.tag.attrs.get(LEAD_FORM_ATTR) !== "live") {
        block("ADR-0028 form-action", where, `A live lead form posts to ${LEAD_PATH} on its own host with method post. This one has action ${JSON.stringify(action ?? null)} and method ${method}.`);
      }
      if (tokens.length !== 1 || (tokens[0]!.attrs.get("type") ?? "").toLowerCase() !== "hidden") {
        block("ADR-0028 form-token", where, `A live lead form carries one hidden input named ${LEAD_TOKEN_FIELD}, this response's token.`);
      }
    } else {
      const opening = fieldset ? page.html.slice(form.tag.start, fieldset.tag.end) : "";
      if (action !== undefined || !fieldset || !fieldset.tag.attrs.has("disabled") || opening !== LEAD_FORM_INERT_OPEN) {
        block("ADR-0028 form-action", where, "A stored lead form is inert and opens with the exact sentinel: no action, its fields in a disabled fieldset. Only the live response turns it on (ADR-0028 decision 2).");
      }
      if (tokens.length !== 0) {
        block("ADR-0028 form-token", where, `A stored lead form carries no ${LEAD_TOKEN_FIELD}: the token is per response, added only by the live opening.`);
      }
    }

    // Honeypot.
    const hidden = (t: Tag) =>
      t.attrs.get("aria-hidden") === "true" || withinEls.some((e) => e.tag.attrs.get("aria-hidden") === "true" && inside(e, t.start));
    const traps = named(LEAD_HONEYPOT_FIELD);
    if (traps.length !== 1 || traps[0]!.attrs.get("tabindex") !== "-1" || !hidden(traps[0]!) || traps[0]!.attrs.get("autocomplete") !== "off") {
      block("ADR-0028 form-honeypot", where, `One honeypot input named ${LEAD_HONEYPOT_FIELD}, with tabindex -1, autocomplete off, and aria-hidden on it or a wrapper.`);
    }

    // Fields: exactly the pack's, nothing else.
    const controls = within.filter(
      (t) =>
        (t.name === "input" || t.name === "textarea" || t.name === "select") &&
        t.attrs.get("name") !== LEAD_HONEYPOT_FIELD &&
        t.attrs.get("name") !== LEAD_TOKEN_FIELD,
    );
    const labels = withinEls.filter((e) => e.tag.name === "label");
    const problems: string[] = [];
    if (controls.length !== expected.fields.length) problems.push(`${controls.length} controls where the pack has ${expected.fields.length}`);
    for (const spec of expected.fields) {
      const found = controls.filter((t) => t.attrs.get("name") === spec.key);
      if (found.length !== 1) {
        problems.push(`${spec.key} appears ${found.length} times`);
        continue;
      }
      const t = found[0]!;
      if (!controlMatches(t, spec.control)) problems.push(`${spec.key} is not a ${spec.control} control`);
      if (t.attrs.has("required") !== spec.required) problems.push(`${spec.key} is ${spec.required ? "not " : ""}required`);
      if (t.attrs.get("maxlength") !== String(spec.maxLength)) problems.push(`${spec.key} maxlength is not ${spec.maxLength}`);
      const id = t.attrs.get("id");
      const label = id ? labels.find((l) => l.tag.attrs.get("for") === id) : undefined;
      if (!label || !visibleText(page.html, label).startsWith(spec.labelStem)) problems.push(`${spec.key} has no label beginning "${spec.labelStem}"`);
    }
    for (const t of controls) {
      const n = t.attrs.get("name") ?? "";
      if (!expected.fields.some((f) => f.key === n)) problems.push(`a control named ${JSON.stringify(n)} is not on the pack's form`);
    }
    if (problems.length > 0) {
      block("ADR-0028 form-fields", where, `The lead form is not exactly the pack's fields: ${problems.join("; ")}. The pack sets them; nothing else is drawn (ADR-0028 decision 1, ADR-0007, INV-4).`);
    }

    // Button and consent line.
    const buttons = withinEls.filter((e) => e.tag.name === "button" || (e.tag.name === "input" && (e.tag.attrs.get("type") ?? "") === "submit"));
    const inputSubmits = within.filter((t) => t.name === "input" && (t.attrs.get("type") ?? "").toLowerCase() === "submit");
    const button = buttons.length === 1 && inputSubmits.length === 0 ? buttons[0]! : undefined;
    if (!button || visibleText(page.html, button) !== expected.button || (button.tag.attrs.get("type") ?? "submit").toLowerCase() !== "submit") {
      block("ADR-0028 form-button", where, `One submit button reading "${expected.button}", the pack's label.`);
    }
    const consents = withinEls.filter((e) => e.tag.attrs.has(LEAD_CONSENT_ATTR));
    const consent = consents.length === 1 ? consents[0]! : undefined;
    const next = consent ? tags.find((t) => t.start >= consent.closeEnd) : undefined;
    const adjacent = consent !== undefined && button !== undefined && next === button.tag && page.html.slice(consent.closeEnd, next.start).trim() === "";
    if (!adjacent) {
      block("ADR-0028 form-consent", where, `One consent line element (${LEAD_CONSENT_ATTR}) directly above the button (LF2).`);
    }
  }
}

/* -------------------------------------------------------------------------- */
/* The gate                                                                   */
/* -------------------------------------------------------------------------- */

export function gateRenderedSite(pages: readonly RenderedPage[], ctx: RenderedGateContext = {}): Finding[] {
  const findings: Finding[] = [];
  const block = (rule: string, where: string, detail: string) => findings.push({ severity: "blocker", rule, where, detail });
  const ownOrigin = ctx.siteUrl ? originOf(ctx.siteUrl) : null;
  const stock = ctx.stock ?? [];
  const paths = stockPaths(stock);
  const byPosition = new Map(stock.map((s) => [s.positionId, s]));
  const mediaById = new Map((ctx.media ?? []).map((m) => [m.id, m]));
  const pagesWithBand: string[] = [];
  const mediaSeen = new Map<string, string>();
  const stockIds = new Set(stock.map((s) => s.mediaId));
  const owners = ownerEntries(ctx.ownerPhotos ?? {});
  const sitePaths = pages.map((p) => p.path);
  for (const [id, owner] of owners) {
    if (stockIds.has(id)) block("ADR-0019 owner-stock-collision", owner.kind, `Media id ${id} is both placed stock and an owner photo; stock rules would hide the owner rules.`);
  }

  for (const page of pages) {
    const { tags, raw, unreadable } = scan(page.html);
    const els = elements(tags);
    const refs = imageRefs(tags, raw);

    // M1: markup the gate reads exactly as a browser does, or the page fails.
    for (const u of unreadable) block("M1 unreadable-markup", `${page.path} ${u.where}`, u.detail);
    scriptFindings(page, tags, raw, block);

    // INV-30 B5: every other load position on our own origin too.
    const imageTags = new Set(refs.flatMap((r) => (r.tag ? [r.tag] : [])));
    for (const ref of loadRefs(tags, raw, imageTags)) {
      const reason = offOriginReason(ref.url, ownOrigin);
      if (reason) {
        block(
          "INV-30 B5 third-party-load",
          `${page.path} ${ref.where}`,
          `Loads ${ref.url.slice(0, 160)}: ${reason}. A generated page requests nothing from another host on load; fonts and styles are served from its own origin.`,
        );
      }
    }

    // KK7-F1: a free offer's terms directly beside every free action.
    offerTermsFindings(page, tags, els, ctx, block);

    // ADR-0028: the lead form, only when a page draws a form.
    leadFormFindings(page, sitePaths, tags, els, ctx, ownOrigin, block);

    // ADR-0019 decision 6: every media reference is placed stock or an approved owner photo at its own position.
    mediaFindings(page, tags, raw, els, refs, stockIds, owners, ctx.pack, block);

    // S2: every image source on our own origin.
    for (const ref of refs) {
      const reason = offOriginReason(ref.url, ownOrigin);
      if (reason) {
        block(
          "INV-29 S2 third-party-image",
          `${page.path} ${ref.where}`,
          `Loads ${ref.url.slice(0, 160)}: ${reason}. Every image serves from our own origin; a third-party image host is never drawn.`,
        );
      }
    }

    // S5: stock never in JSON-LD image or logo.
    for (const r of raw) {
      if (r.name !== "script" || (r.attrs.get("type") ?? "").toLowerCase() !== "application/ld+json") continue;
      let parsed: unknown;
      try {
        parsed = JSON.parse(r.body);
      } catch {
        block("jsonld unparseable", page.path, "A JSON-LD block does not parse, so what it asserts cannot be checked.");
        continue;
      }
      for (const value of jsonLdImageValues(parsed)) {
        if (isStockReference(value, paths, stock)) {
          block("INV-29 S5 stock-in-jsonld", page.path, `JSON-LD image or logo carries stock (${value.slice(0, 120)}). Stock is never structured data about the business.`);
        }
      }
    }

    // S5: stock never the og:image.
    for (const tag of tags) {
      if (tag.name !== "meta" || tag.closing) continue;
      const key = shareImageKey(tag);
      const content = tag.attrs.get("content") ?? "";
      if (key && isStockReference(content, paths, stock)) {
        block("INV-29 S5 stock-in-og-image", `${page.path} <meta ${key}>`, "A stock photo is never the page's share image.");
      }
    }

    // The bands.
    const bands = els.filter((e) => e.tag.name === "figure" && hasClass(e.tag, "atmos"));
    const sections = els.filter((e) => e.tag.name === "section");
    const containers = els.filter(
      (e) => e.tag.name === "blockquote" || hasClass(e.tag, "reviews") || hasClass(e.tag, "testimonial") || hasClass(e.tag, "review"),
    );
    const inside = (outer: Element, at: number) => outer.tag.end <= at && at < outer.closeStart;
    const bandAt = (at: number) => bands.find((b) => inside(b, at));

    // Every stock image sits in its own band, never in a section or a review.
    for (const tag of tags) {
      if (tag.closing || (tag.name !== "img" && tag.name !== "source")) continue;
      const urls = [tag.attrs.get("src") ?? "", ...srcsetUrls(tag.attrs.get("srcset") ?? "")].filter(Boolean);
      const isStock = urls.some((u) => isStockReference(u, paths, stock)) || bandAt(tag.start) !== undefined;
      if (!isStock) continue;
      const where = `${page.path} <${tag.name}>`;
      const section = sections.find((s) => inside(s, tag.start));
      if (section) {
        block("INV-29 S5 stock-inside-section", where, `A stock image renders inside the ${sectionKindOf(section.tag)} section. Stock sits between sections, never in one.`);
      }
      const container = containers.find((c) => inside(c, tag.start));
      if (container) {
        block("INV-29 S5 stock-in-review", where, "A stock image renders inside a review or testimonial component. Never beside a claim (bound 4).");
      }
      if (!bandAt(tag.start)) {
        block("INV-29 S5 stock-outside-band", where, "A stock image renders outside its atmosphere band, where no credit line and no neighbour rule hold it.");
      }
    }

    if (bands.length > 0) pagesWithBand.push(page.path);
    if (bands.length > 1) block("INV-29 stock-count", page.path, `${bands.length} stock bands on one page. At most one (ADR-0020 decision 1).`);

    for (const band of bands) {
      const positionId = band.tag.attrs.get("data-stock-position") ?? "";
      const where = `${page.path} stock band ${positionId || "(no position)"}`;
      const image = byPosition.get(positionId);
      if (!image) {
        block("INV-29 stock-unrecorded", where, "A stock band renders with no placement record for its position, so its photo cannot be checked.");
        continue;
      }
      const first = mediaSeen.get(image.mediaId);
      if (first) block("INV-29 stock-count", where, `The same stock photo also renders on ${first}. Never the same photo twice on a site.`);
      else mediaSeen.set(image.mediaId, page.path);

      const within = tags.filter((t) => !t.closing && inside(band, t.start));
      const own = new Set(paths.keys());
      for (const t of within) {
        if (t.name !== "img" && t.name !== "source") continue;
        const urls = [t.attrs.get("src") ?? "", ...srcsetUrls(t.attrs.get("srcset") ?? "")].filter(Boolean);
        for (const u of urls) {
          if (!own.has(u) || paths.get(u) !== image) {
            block("INV-29 stock-mismatch", where, `The band loads ${u.slice(0, 120)}, which is not a variant of the photo placed at this position.`);
          }
        }
        if (t.name === "img" && t.attrs.get("alt") !== image.alt) {
          block("INV-29 stock-alt-mismatch", where, "The band's alt is not the recorded template alt.");
        }
      }

      // The media row match, on id and alt. The row's credit fields are not
      // compared: nothing on the page shows them since S6 was retired.
      if (ctx.media) {
        const row = mediaById.get(image.mediaId);
        if (!row) {
          block("INV-29 stock-credit-unmatched", where, `No tenant media row ${image.mediaId} backs this band.`);
        } else if (row.altText !== image.alt) {
          block("INV-29 stock-credit-unmatched", where, "The band's alt does not match the tenant media row it was minted from.");
        }
      }

      // Bound 4 as rendered: both neighbours are safe kinds.
      const before = sections.filter((s) => s.closeEnd <= band.tag.start).sort((a, b) => b.closeEnd - a.closeEnd)[0];
      const after = sections.filter((s) => s.tag.start >= band.closeEnd).sort((a, b) => a.tag.start - b.tag.start)[0];
      for (const [side, s] of [["before", before], ["after", after]] as const) {
        const kind = s ? sectionKindOf(s.tag) : "nothing";
        if (!s || !isStockSafeNeighbor(kind as SectionKind)) {
          block("INV-29 stock-unsafe-neighbour", where, `The section ${side} the band is ${kind}. Stock sits only between services, process, faq and cta (bound 4).`);
        }
      }
    }
  }

  if (pagesWithBand.length > STOCK_MAX_PAGES) {
    block("INV-29 stock-count", pagesWithBand.join(", "), `Stock bands on ${pagesWithBand.length} pages. At most ${STOCK_MAX_PAGES} (ADR-0020 decision 1).`);
  }
  return findings;
}
