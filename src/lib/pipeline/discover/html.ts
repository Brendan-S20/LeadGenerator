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
