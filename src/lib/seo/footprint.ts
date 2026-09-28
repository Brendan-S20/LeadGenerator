import { createHash } from "node:crypto";
import { decodeEntities } from "@/lib/pipeline/qa-rendered";

/**
 * Template footprint measurement. docs/08-seo-standard.md section 5.
 *
 * The risk being measured, in Google's words [G]: scaled content abuse is
 * "many pages ... generated for the primary purpose of manipulating search
 * rankings" and names "creating multiple sites with the intent of hiding the
 * scaled nature of the content". docs/08 adds that identical DOM and copy
 * skeletons across hundreds of domains are a machine-detectable fingerprint.
 *
 * Neither Google nor any study we hold publishes a numeric similarity
 * threshold. Everything here measures; nothing here passes or fails. A caller
 * that wants a gate needs a sourced number first, and there is none today.
 *
 * Pure functions over rendered HTML strings. No DOM, no network. The parser is
 * a tokenizer sized to what `renderSite` emits, not a general HTML parser.
 */

/** Tags whose open or close ends a run of text: each run is one "block". */
const BLOCK_TAGS = new Set([
  "a", "address", "article", "aside", "blockquote", "br", "button", "dd", "details", "div", "dl", "dt",
  "figcaption", "figure", "footer", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main",
  "nav", "ol", "p", "section", "summary", "table", "td", "th", "tr", "ul",
]);
const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);

export interface ParsedDocument {
  /** Crawler-visible text runs in the body, whitespace collapsed, in order. */
  readonly blocks: string[];
  readonly title: string;
  readonly description: string;
  /** One token per body element in document order: `tag` plus its sorted classes. */
  readonly skeleton: string[];
  /** Root-to-element token paths, one per body element. */
  readonly paths: string[];
  /** Every class name used in the body. */
  readonly classes: Set<string>;
  /** The inline stylesheet text, concatenated. */
  readonly css: string;
  /** Parsed `application/ld+json` payloads. Unparseable ones are skipped. */
  readonly jsonLd: unknown[];
}

const collapse = (s: string) => s.replace(/\s+/g, " ").trim();

/** Named entities the renderer writes that `decodeEntities` leaves alone. */
const NAMED: Record<string, string> = { middot: "\u00b7", nbsp: " ", rarr: "\u2192", larr: "\u2190", times: "\u00d7", hellip: "\u2026", copy: "\u00a9", rsquo: "\u2019", lsquo: "\u2018", ldquo: "\u201c", rdquo: "\u201d" };
const decode = (s: string) => decodeEntities(s).replace(/&([a-z]+);/g, (m, n: string) => NAMED[n] ?? m);
const attr = (attrs: string, name: string): string | null => {
  const m = new RegExp(`\\b${name}\\s*=\\s*"([^"]*)"`, "i").exec(attrs);
  return m ? decode(m[1] as string) : null;
};

export function parseDocument(html: string): ParsedDocument {
  let doc = html.replace(/<!--[\s\S]*?-->/g, "");
  let css = "";
  doc = doc.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (_m, body: string) => {
    css += body;
    return "";
  });
  const jsonLd: unknown[] = [];
  doc = doc.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (_m, attrs: string, body: string) => {
    if (/application\/ld\+json/i.test(attrs)) {
      try {
        jsonLd.push(JSON.parse(body));
      } catch {
        /* skipped: a shape we cannot read is not a shape we can compare */
      }
    }
    return "";
  });

  const title = collapse(decode(/<title>([\s\S]*?)<\/title>/i.exec(doc)?.[1] ?? ""));
  const metaDesc = /<meta\b[^>]*name="description"[^>]*>/i.exec(doc)?.[0] ?? "";
  const description = collapse(attr(metaDesc, "content") ?? "");

  const bodyStart = doc.search(/<body\b/i);
  const body = bodyStart >= 0 ? doc.slice(bodyStart) : doc;

  const blocks: string[] = [];
  const skeleton: string[] = [];
  const paths: string[] = [];
  const classes = new Set<string>();
  const stack: string[] = [];
  let buffer = "";
  const flush = () => {
    const text = collapse(decode(buffer));
    if (text) blocks.push(text);
    buffer = "";
  };

  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*)>/g;
  let last = 0;
  for (let m = tag.exec(body); m; m = tag.exec(body)) {
    buffer += body.slice(last, m.index);
    last = tag.lastIndex;
    const closing = m[1] === "/";
    const name = (m[2] as string).toLowerCase();
    if (BLOCK_TAGS.has(name)) flush();
    else buffer += " ";
    if (closing) {
      for (let i = stack.length - 1; i >= 0; i--) {
        if ((stack[i] as string).split(".")[0] === name) {
          stack.length = i;
          break;
        }
      }
      continue;
    }
    const cls = (attr(m[3] as string, "class") ?? "").split(/\s+/).filter(Boolean).sort();
    for (const c of cls) classes.add(c);
    const token = [name, ...cls].join(".");
    skeleton.push(token);
    paths.push([...stack, token].join(">"));
    if (!VOID_TAGS.has(name) && !(m[3] as string).trim().endsWith("/")) stack.push(token);
  }
  buffer += body.slice(last);
  flush();

  return { blocks, title, description, skeleton, paths, classes, css, jsonLd };
}

/** The tenant values that a template substitutes. Masked before any text comparison. */
export interface FactMask {
  readonly name?: readonly string[];
  readonly phone?: readonly string[];
  readonly place?: readonly string[];
  readonly service?: readonly string[];
  readonly street?: readonly string[];
  readonly region?: readonly string[];
  readonly other?: readonly string[];
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Replaces each tenant value with its slot name, longest first, so
 * "Call Vandenberg Roofing at (313) 884-0142" and "Call Dobry Electric at
 * (586) 771-0388" both read "Call {name} at {phone}". This is the point of the
 * audit: a sentence with a variable in it is one template sentence, not two.
 */
export function maskFacts(text: string, mask: FactMask): string {
  const pairs: [string, string][] = [];
  for (const [slot, values] of Object.entries(mask) as [string, readonly string[] | undefined][]) {
    for (const v of values ?? []) if (v.trim().length >= 2) pairs.push([v.trim(), `{${slot}}`]);
  }
  pairs.sort((a, b) => b[0].length - a[0].length);
  let out = text;
  for (const [value, slot] of pairs) {
    const edge = /^\w/.test(value) ? "\\b" : "";
    const tail = /\w$/.test(value) ? "\\b" : "";
    out = out.replace(new RegExp(`${edge}${escapeRe(value)}${tail}`, "gi"), slot);
  }
  /* Any number left is a value, not template copy: a step counter, an hour,
     a year count. The words around it stay literal. */
  return out.replace(/\$?\d[\d,.:]*%?/g, "{n}");
}

export function words(text: string): string[] {
  return text.split(/\s+/).filter((w) => /[A-Za-z0-9{]/.test(w));
}

/** Sentences inside blocks. A block with no terminal punctuation is one sentence. */
export function sentences(blocks: readonly string[]): string[] {
  return blocks.flatMap((b) => b.split(/(?<=[.!?])\s+(?=[A-Z0-9{])/)).map(collapse).filter(Boolean);
}

/** k-token shingles, the near-duplicate unit of Broder (1997). */
export function shingles(tokens: readonly string[], k: number): Set<string> {
  const out = new Set<string>();
  if (tokens.length < k) {
    if (tokens.length > 0) out.add(tokens.join(" "));
    return out;
  }
  for (let i = 0; i + k <= tokens.length; i++) out.add(tokens.slice(i, i + k).join(" "));
  return out;
}

export function jaccard<T>(a: ReadonlySet<T>, b: ReadonlySet<T>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

export interface SharedText {
  readonly totalWords: number;
  readonly sharedWords: number;
  /** Each shared block once, with its word count and how often it occurs in `blocks`. */
  readonly strings: { text: string; words: number; occurrences: number }[];
}

/**
 * How much of `blocks` (one tenant, masked) is text that also appears in
 * `other` (another tenant, masked). Word weighted: a shared "Call" is one
 * word, a shared paragraph is its length.
 */
export function sharedText(blocks: readonly string[], other: ReadonlySet<string>): SharedText {
  let totalWords = 0;
  let sharedWords = 0;
  const counts = new Map<string, number>();
  for (const b of blocks) {
    const n = words(b).length;
    totalWords += n;
    if (other.has(b)) {
      sharedWords += n;
      counts.set(b, (counts.get(b) ?? 0) + 1);
    }
  }
  const strings = [...counts.entries()]
    .map(([text, occurrences]) => ({ text, words: words(text).length, occurrences }))
    .sort((a, b) => b.words * b.occurrences - a.words * a.occurrences);
  return { totalWords, sharedWords, strings };
}

/**
 * A JSON-LD payload's shape: every key path with the JSON type at it, values
 * dropped, array indexes folded to `[]`. Two sites with the same shape carry
 * the same structured-data skeleton whatever their values say.
 */
export function jsonShape(value: unknown, prefix = "$"): string[] {
  if (Array.isArray(value)) {
    const inner = new Set(value.flatMap((v) => jsonShape(v, `${prefix}[]`)));
    return [`${prefix}:array`, ...inner];
  }
  if (value !== null && typeof value === "object") {
    const out = [`${prefix}:object`];
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k === "@type" || k === "@context") out.push(`${prefix}.${k}=${String(v)}`);
      else out.push(...jsonShape(v, `${prefix}.${k}`));
    }
    return out;
  }
  return [`${prefix}:${value === null ? "null" : typeof value}`];
}

/** CSS rules as a set, whitespace normalized, so two stylesheets compare by rule. */
export function cssRules(css: string): Set<string> {
  return new Set(
    css
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("}")
      .map((r) => r.replace(/\s+/g, " ").trim())
      .filter((r) => r.includes("{")),
  );
}

export function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}
