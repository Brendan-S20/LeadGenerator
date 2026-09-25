import type { Finding } from "./qa";
import { STOCK_MAX_PAGES } from "@/lib/design/stock-positions";
import {
  STOCK_VARIANT_WIDTHS,
  isStockSafeNeighbor,
  stockCreditText,
  type StockImage,
} from "@/lib/photos/stock";
import type { SectionKind } from "@/lib/schemas/site";
import type { StockPlacedMedia } from "@/lib/schemas/stock";
import { MEDIA_ROUTE } from "./stock";

/**
 * The QA gate over rendered pages. INV-29 conditions S2, S5 and S6; ADR-0020
 * decision 5's credit integrity check.
 *
 * `runQaGate` judges the structured pages a model wrote. This judges the HTML
 * that will actually be served, because the three things checked here exist
 * only after render: which URLs an image loads from, where a stock photo sits
 * in the markup, and whether its credit line is on the page. Every finding is
 * a blocker. Nothing here warns.
 *
 * S2. Any `img` src or srcset, `picture` or other `source` src or srcset, CSS
 * `url()` (in a style element or a style attribute), and the other places a
 * page can pull an image from (`input type=image`, SVG `image`, `poster`,
 * `object`, `embed`, legacy `background`, an icon or image preload link, and
 * `og:image` or `twitter:image`) must resolve to our own origin: a relative or
 * root-relative path, or an absolute URL on the site's own canonical origin.
 * Any other host fails, protocol-relative included, and so does any other
 * scheme (`data:`, `blob:`), because neither is a path we serve. What the
 * renderer emits absolute today is head metadata and links, never an image:
 * the canonical link, JSON-LD `url`, the Google Fonts stylesheet and
 * preconnects, the claim link and the Pexels credit anchor. None of those is
 * an image source and none is scanned as one.
 *
 * S5, rendered. No stock URL in JSON-LD `image` or `logo` (or any image-shaped
 * key) or in `og:image`; no stock image inside a `section` element (so never
 * inside a review, a testimonial, or any component with a claim), and never
 * outside its own band.
 *
 * Credit integrity. Every stock band on a page carries its credit line: one
 * anchor to the photo's Pexels page reading "Photo by {name} on Pexels",
 * matching the placement record and, where given, the tenant media row it was
 * minted from. The band's image loads only its own placed variants and its alt
 * is the recorded alt. At most one band per page, on at most two pages, never
 * the same photo twice. Its neighbours, as rendered, are safe section kinds.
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
  /** The tenant media rows the placements were minted as. When given, credits are held to them. */
  readonly media?: readonly Pick<StockPlacedMedia, "id" | "photographerName" | "providerPageUrl" | "altText">[];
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

const ATTR = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function parseAttrs(source: string): Map<string, string> {
  const attrs = new Map<string, string>();
  for (const m of source.matchAll(ATTR)) {
    const name = m[1]!.toLowerCase();
    if (attrs.has(name)) continue;
    attrs.set(name, decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return attrs;
}

/** Comments and raw-text bodies are blanked (same length) so offsets stay true and nothing inside them reads as a tag. */
function scan(html: string): { tags: Tag[]; raw: RawText[] } {
  let text = html.replace(/<!--[\s\S]*?-->/g, (m) => " ".repeat(m.length));
  const raw: RawText[] = [];
  text = text.replace(/<(script|style)\b([^>]*)>([\s\S]*?)<\/\1\s*>/gi, (m, name: string, attrs: string, body: string) => {
    raw.push({ name: name.toLowerCase() as RawText["name"], attrs: parseAttrs(attrs), body });
    const open = `<${name}${attrs}>`;
    const close = m.slice(open.length + body.length);
    return open + " ".repeat(body.length) + close;
  });
  const tags: Tag[] = [];
  const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9:-]*)((?:\s+[^\s"'>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>/g;
  for (const m of text.matchAll(TAG)) {
    tags.push({
      name: m[2]!.toLowerCase(),
      closing: m[1] === "/",
      attrs: parseAttrs(m[3] ?? ""),
      start: m.index!,
      end: m.index! + m[0].length,
    });
  }
  return { tags, raw };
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

/** Every URL a piece of CSS may load: `url()`, bare strings in `image-set()`, and `@import`. */
export function cssUrls(css: string): string[] {
  const clean = css.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_m, hex: string) => String.fromCodePoint(parseInt(hex, 16)));
  const out: string[] = [];
  for (const m of clean.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*?))\s*\)/gi)) out.push((m[1] ?? m[2] ?? m[3] ?? "").trim());
  for (const m of clean.matchAll(/image-set\(([^)]*)\)/gi)) {
    for (const s of m[1]!.matchAll(/"([^"]*)"|'([^']*)'/g)) out.push(s[1] ?? s[2] ?? "");
  }
  for (const m of clean.matchAll(/@import\s+(?:"([^"]*)"|'([^']*)')/gi)) out.push(m[1] ?? m[2] ?? "");
  return out;
}

interface ImageRef {
  readonly url: string;
  readonly where: string;
  readonly tag?: Tag;
}

const IMAGE_META = new Set(["og:image", "og:image:url", "og:image:secure_url", "twitter:image", "twitter:image:src"]);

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
        const key = (a.get("property") ?? a.get("name") ?? "").toLowerCase();
        if (IMAGE_META.has(key)) add(a.get("content"), `<meta ${key}>`, tag);
        break;
      }
      default:
        break;
    }
    if (a.has("background")) add(a.get("background"), `<${tag.name} background>`, tag);
    const style = a.get("style");
    if (style) for (const u of cssUrls(style)) add(u, `<${tag.name} style> url()`, tag);
  }
  for (const r of raw) {
    if (r.name === "style") for (const u of cssUrls(r.body)) add(u, "<style> url()");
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

function textOf(html: string, from: number, to: number): string {
  return decodeEntities(html.slice(from, to).replace(/<[^>]*>/g, "")).replace(/\s+/g, " ").trim();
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

  for (const page of pages) {
    const { tags, raw } = scan(page.html);
    const els = elements(tags);

    // S2: every image source on our own origin.
    for (const ref of imageRefs(tags, raw)) {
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
      const key = (tag.attrs.get("property") ?? tag.attrs.get("name") ?? "").toLowerCase();
      const content = tag.attrs.get("content") ?? "";
      if (IMAGE_META.has(key) && isStockReference(content, paths, stock)) {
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
        block("INV-29 stock-unrecorded", where, "A stock band renders with no placement record for its position, so its photo and credit cannot be checked.");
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

      // Credit integrity (S6, ADR-0020 decision 5).
      const caption = els.find((e) => e.tag.name === "figcaption" && inside(band, e.tag.start));
      const anchors = caption ? els.filter((e) => e.tag.name === "a" && inside(caption, e.tag.start)) : [];
      const expected = stockCreditText(image.credit);
      const match = anchors.filter(
        (a) => a.tag.attrs.get("href") === image.credit.pageUrl && textOf(page.html, a.tag.end, a.closeStart) === expected,
      );
      if (!caption || match.length !== 1) {
        block(
          "INV-29 S6 stock-credit-missing",
          where,
          `The band does not carry its credit line: one link to ${image.credit.pageUrl} reading "${expected}" (bound 6).`,
        );
      }
      if (ctx.media) {
        const row = mediaById.get(image.mediaId);
        if (!row) {
          block("INV-29 stock-credit-unmatched", where, `No tenant media row ${image.mediaId} backs this band.`);
        } else if (
          row.photographerName !== image.credit.photographerName ||
          row.providerPageUrl !== image.credit.pageUrl ||
          row.altText !== image.alt
        ) {
          block("INV-29 stock-credit-unmatched", where, "The band's credit or alt does not match the tenant media row it was minted from.");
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
