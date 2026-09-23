/**
 * Just enough HTML reading for DISCOVER, with no parser dependency.
 *
 * This does not build a DOM and does not try to. It reads the handful of
 * structures the extractor trusts: JSON-LD blocks, meta tags, the title, anchor
 * elements, elements carrying a given attribute value, and visible text split
 * into lines at block boundaries. Anything it cannot read cleanly it skips,
 * which is the right failure: a fact the parser cannot find with confidence is
 * absent (INV-9), and absence is correct.
 */

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  lsquo: "'",
  rsquo: "'",
  ldquo: '"',
  rdquo: '"',
  hellip: "...",
  copy: "(c)",
  reg: "(R)",
  trade: "(TM)",
  middot: " ",
  bull: " ",
};

/** Decode entities and fold typographic punctuation to plain ASCII forms. */
export function decodeEntities(text: string): string {
  return text
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) => safeFromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d{1,7});/g, (_, dec: string) => safeFromCodePoint(parseInt(dec, 10)))
    .replace(/&([a-z]+);/gi, (m, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? m)
    .replace(/[\u2013\u2014\u2212]/g, "-")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\u00a0/g, " ");
}

function safeFromCodePoint(n: number): string {
  try {
    return String.fromCodePoint(n);
  } catch {
    return "";
  }
}

/** Collapse runs of whitespace and trim. */
export function squash(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Strip tags from a fragment and return its decoded, squashed text. */
export function innerText(fragment: string): string {
  return squash(decodeEntities(fragment.replace(/<[^>]*>/g, " ")));
}

function withoutComments(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, " ");
}

/** Attribute value from a tag's attribute string, quoted or bare. */
export function attr(tag: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i");
  const m = re.exec(tag);
  if (!m) return null;
  return decodeEntities(m[1] ?? m[2] ?? m[3] ?? "");
}

/** Every JSON-LD block that parses. A block that does not parse is skipped. */
export function jsonLdBlocks(html: string, maxBlockBytes = 256 * 1024): unknown[] {
  const out: unknown[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const type = attr(m[1] ?? "", "type");
    if (!type || type.trim().toLowerCase() !== "application/ld+json") continue;
    const body = m[2] ?? "";
    if (body.length > maxBlockBytes) continue;
    try {
      out.push(JSON.parse(body.replace(/^\s*<!\[CDATA\[|\]\]>\s*$/g, "")));
    } catch {
      // Malformed JSON-LD is common and is simply not a source.
    }
  }
  return out;
}

/** A `<meta>` content by `property` or `name`. */
export function metaContent(html: string, key: string): string | null {
  const re = /<meta\b[^>]*>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const tag = m[0];
    const k = attr(tag, "property") ?? attr(tag, "name");
    if (k && k.toLowerCase() === key.toLowerCase()) {
      const content = attr(tag, "content");
      if (content !== null) return squash(content);
    }
  }
  return null;
}

export function titleText(html: string): string | null {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return m ? innerText(m[1] ?? "") : null;
}

export interface Anchor {
  href: string;
  text: string;
}

export function anchors(html: string): Anchor[] {
  const out: Anchor[] = [];
  const re = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  const clean = withoutComments(html);
  while ((m = re.exec(clean)) !== null) {
    const href = attr(m[1] ?? "", "href");
    if (href === null) continue;
    out.push({ href: href.trim(), text: innerText(m[2] ?? "") });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Links for discovery, with the region they sit in                           */
/* -------------------------------------------------------------------------- */

export interface PageLink {
  href: string;
  text: string;
  /** Inside a nav, header or footer structure, rather than the page body. */
  inNav: boolean;
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr",
]);

/** Elements that are navigation by name. */
const NAV_TAGS = new Set(["nav", "header", "footer"]);

/** A class or id naming a navigation structure, as a substring: `site-menu`, `navbar`, `main-header`. */
const NAVISH_ATTR = /menu|nav|header|footer/i;

function isNavish(tagName: string, attrs: string): boolean {
  if (NAV_TAGS.has(tagName)) return true;
  const role = attr(attrs, "role");
  if (role && /\b(?:navigation|menu|menubar|banner|contentinfo)\b/i.test(role)) return true;
  const cls = attr(attrs, "class");
  const id = attr(attrs, "id");
  return (cls !== null && NAVISH_ATTR.test(cls)) || (id !== null && NAVISH_ATTR.test(id));
}

/**
 * Character ranges covered by nav-ish elements. One pass over the tags,
 * pairing each close with the nearest open of the same name (a stack per
 * name), so a page of thousands of `menu-item` elements costs one scan, not
 * one scan each. Malformed nesting pairs imperfectly and that is fine: a link
 * misfiled as body rather than nav is still followed, only tagged differently.
 */
function navRanges(html: string): Array<[number, number]> {
  const tagRe = /<(\/?)([a-z][a-z0-9-]*)\b([^>]*)>/gi;
  const stacks = new Map<string, Array<{ at: number; navish: boolean }>>();
  const ranges: Array<[number, number]> = [];
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const closing = m[1] === "/";
    const name = (m[2] ?? "").toLowerCase();
    const attrs = m[3] ?? "";
    if (VOID_TAGS.has(name)) continue;
    let stack = stacks.get(name);
    if (!stack) {
      stack = [];
      stacks.set(name, stack);
    }
    if (!closing) {
      if (attrs.trimEnd().endsWith("/")) continue;
      stack.push({ at: m.index, navish: isNavish(name, attrs) });
      continue;
    }
    const open = stack.pop();
    if (open?.navish) ranges.push([open.at, tagRe.lastIndex]);
  }
  // A nav element left unclosed runs to the end of the document. That is the
  // browser's reading too, and a stray `<footer>` should not hide its links.
  for (const [name, stack] of stacks) {
    if (!NAV_TAGS.has(name)) continue;
    for (const open of stack) ranges.push([open.at, html.length]);
  }
  return ranges.sort((a, b) => a[0] - b[0]);
}

function covered(ranges: Array<[number, number]>, index: number): boolean {
  for (const [start, end] of ranges) {
    if (start > index) return false;
    if (index < end) return true;
  }
  return false;
}

/**
 * Every `<a href>` on the page, in document order, each tagged with whether it
 * sits inside a navigation structure. Unlike `anchors`, this does not require
 * a closing `</a>`: a menu written as `<li><a href=/about>About</li>` is common
 * on hand-built small-business sites and its link is still a link. The text is
 * read up to the next `</a>` or `<a`, whichever comes first, and capped.
 */
export function pageLinks(html: string): PageLink[] {
  const clean = withoutComments(html)
    .replace(/<(script|style|template|noscript)\b[\s\S]*?<\/\1\s*>/gi, (block) => " ".repeat(block.length));
  const ranges = navRanges(clean);
  const out: PageLink[] = [];
  const re = /<a\b([^>]*)>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const href = attr(m[1] ?? "", "href");
    if (href === null) continue;
    const rest = clean.slice(re.lastIndex, re.lastIndex + 600);
    const stop = rest.search(/<\/a\s*>|<a\b/i);
    const text = innerText(stop === -1 ? rest.slice(0, 200) : rest.slice(0, stop)).slice(0, 200);
    out.push({ href: href.trim(), text, inNav: covered(ranges, m.index) });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Sitemaps                                                                    */
/* -------------------------------------------------------------------------- */

export interface SitemapDoc {
  kind: "urlset" | "index" | "unknown";
  locs: string[];
}

/** No sitemap a small business publishes needs more entries than this to find its About page. */
export const SITEMAP_MAX_LOCS = 2_000;

/**
 * The `<loc>` values of a sitemap or sitemap index, decoded. Anything that is
 * not recognisably a sitemap is `unknown` with no locations, which the caller
 * treats as nothing: a malformed sitemap is silently not a source.
 */
export function parseSitemap(xml: string): SitemapDoc {
  const head = xml.slice(0, 4096);
  const kind: SitemapDoc["kind"] = /<(?:[a-z0-9]+:)?sitemapindex\b/i.test(head)
    ? "index"
    : /<(?:[a-z0-9]+:)?urlset\b/i.test(head)
      ? "urlset"
      : "unknown";
  if (kind === "unknown") return { kind, locs: [] };
  const locs: string[] = [];
  const re = /<(?:[a-z0-9]+:)?loc>\s*(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?\s*<\/(?:[a-z0-9]+:)?loc>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml)) !== null && locs.length < SITEMAP_MAX_LOCS) {
    const loc = decodeEntities((m[1] ?? "").trim());
    if (loc.length > 0 && loc.length <= 2048) locs.push(loc);
  }
  return { kind, locs };
}

/**
 * The text of every element whose `attrName` attribute contains `token` as a
 * whitespace separated word, or its `content` attribute when it has one (the
 * microdata idiom for a machine value). Reads to the element's own closing
 * tag, non-greedy, which is right for the leaf elements these markers sit on.
 */
export function elementsWithToken(html: string, attrName: "itemprop" | "class", token: string): string[] {
  const out: string[] = [];
  const re = /<([a-z][a-z0-9]*)\b([^>]*)>/gi;
  const clean = withoutComments(html);
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const tagName = (m[1] ?? "").toLowerCase();
    const attrs = m[2] ?? "";
    const value = attr(attrs, attrName);
    if (!value || !value.split(/\s+/).includes(token)) continue;
    const content = attr(attrs, "content");
    if (content !== null) {
      out.push(squash(content));
      continue;
    }
    const rest = clean.slice(re.lastIndex);
    const close = new RegExp(`</${tagName}\\s*>`, "i").exec(rest);
    if (!close) continue;
    out.push(innerText(rest.slice(0, close.index)));
  }
  return out;
}

const BLOCK_TAGS =
  "address|article|aside|blockquote|br|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|li|main|nav|ol|p|pre|section|table|td|th|tr|ul";

/**
 * Visible text as lines, split at block boundaries. Scripts, styles, templates,
 * inline SVG and noscript blocks are removed first. Each line is squashed.
 */
export function textLines(html: string): string[] {
  const stripped = withoutComments(html)
    .replace(/<(script|style|template|svg|noscript|iframe|head)\b[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(new RegExp(`<\\/?(?:${BLOCK_TAGS})\\b[^>]*>`, "gi"), "\n")
    .replace(/<[^>]*>/g, " ");
  return decodeEntities(stripped)
    .split(/\n+/)
    .map(squash)
    .filter((l) => l.length > 0);
}
