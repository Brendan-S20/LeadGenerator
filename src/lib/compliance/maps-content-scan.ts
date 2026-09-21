import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

/**
 * A mechanical scan for Google Maps Content markers in places they must never
 * reach: the committed fixture tree and the handoff prompt directory.
 *
 * Why this exists. The handoff channel writes prompt files to `out/handoff/`
 * and records fixtures into `src/lib/pipeline/__fixtures__/`, which is
 * committed and pushed. If a prospect's facts are ever Places derived, that
 * path stores, transmits and reshares Google Maps Content. That is the category
 * Google suspends Cloud projects over, with no cure period, so the guard has to
 * be a build failure rather than a review habit.
 *
 * INV-21: a Places value never persists to disk. Only `place_id` may be stored,
 * and only in the database column that the 30 day purge job owns, never here.
 * INV-22: a preview is seeded only from non-Google sources, meaning the
 * prospect's own site, their own submission, or public registry data.
 *
 * This scan is deliberately dumb. It reads bytes and matches shapes. It cannot
 * tell a synthetic marker from a real one and it is not supposed to try: a
 * fixture that carries the shape teaches the next recording to carry the value.
 */

export type MarkerClass =
  | "place_id"
  | "places_resource_name"
  | "maps_uri"
  | "google_maps_uri_field"
  | "photo_reference"
  | "photos_resource_name"
  | "lat_lng_pair";

export interface MapsContentHit {
  /** Path as the reader should see it, relative to the repository root. */
  file: string;
  /** One based line number of the start of the match. */
  line: number;
  markerClass: MarkerClass;
  /** The matched text, whitespace collapsed and truncated. */
  excerpt: string;
}

/** One sentence per class, printed with the failing line. */
const WHY: Record<MarkerClass, string> = {
  place_id:
    "A place id identifies a Google Maps record, and the Service Specific Terms permit storing it only in the live database row that the purge job owns, never in a committed file.",
  places_resource_name:
    "A `places/` resource name is a place id in its v1 spelling, so it carries the same restriction and the same suspension risk.",
  maps_uri:
    "A Maps URI is Google Maps Content, and committing one reshares it to every clone of this repository and to any model session the handoff channel feeds.",
  google_maps_uri_field:
    "The `googleMapsUri` field only appears when a Places response was written out whole, which means the rest of that response is on disk too.",
  photo_reference:
    "A photo reference is a token for Google supplied media, and INV-14 plus the INV-6 ruling make that media owner authorized or licensed stock only, never cached.",
  photos_resource_name:
    "A `photos/` resource name is the v1 form of a photo reference and is restricted the same way.",
  lat_lng_pair:
    "A coordinate pair adjacent in the text is the shape of a Places geometry block, which may be cached for thirty days in the database and never written to a file.",
};

const CITATION =
  "INV-21: a Places value never persists to disk. INV-22: a preview is seeded only from non-Google sources.";

interface LiteralPattern {
  markerClass: MarkerClass;
  re: RegExp;
}

/**
 * Literal shapes. Each regex carries the global flag and is cloned per file so
 * that `lastIndex` never leaks between scans.
 */
const LITERAL_PATTERNS: LiteralPattern[] = [
  // Place ids are base64url text behind a well known prefix. Real ones run 27
  // characters; the floor here is lower so a truncated paste still trips.
  { markerClass: "place_id", re: /\bChIJ[A-Za-z0-9_-]{8,}/g },
  // An assignment to a place id key, whatever the value looks like. The shape
  // is required so that prose banning the field does not trip the scan.
  {
    markerClass: "place_id",
    re: /["'`]?\b(?:place_id|placeId|placeID)["'`]?\s*[:=]\s*["'`][^"'`\n]{4,}["'`]/g,
  },
  { markerClass: "places_resource_name", re: /\bplaces\/[A-Za-z0-9_-]{4,}/g },
  {
    markerClass: "maps_uri",
    re: /\b(?:maps\.google\.[a-z]{2,3}(?:\.[a-z]{2,3})?|google\.[a-z]{2,3}(?:\.[a-z]{2,3})?\/maps|maps\.googleapis\.com|maps\.gstatic\.com|maps\.app\.goo\.gl|goo\.gl\/maps)[^\s"'`<>)\]]*/gi,
  },
  { markerClass: "google_maps_uri_field", re: /\bgoogle_?maps_?uri\b/gi },
  { markerClass: "photo_reference", re: /\bphoto_?reference\b/gi },
  { markerClass: "photos_resource_name", re: /\bphotos\/[A-Za-z0-9_-]{16,}/g },
];

const GEO_KEYWORD =
  /\b(lat|latitude|lng|lon|longitude|lat_?lng|latlng|coordinate|coordinates|geometry|viewport|southwest|northeast)\b/i;

/** A decimal number, at most three integer digits, so a coordinate fits and a year does not. */
const DECIMAL = /-?\d{1,3}\.\d+/g;

/** Units that make a number a measurement rather than a coordinate. */
const UNIT_SUFFIX = /^\s*(?:%|px|em|rem|pt|vh|vw|ms|s|kg|lbs?|mi|km|ft|in|hrs?|x)\b/i;

/** Characters that mean the match is a fragment of something larger. */
const FRAGMENT_PREFIX = new Set(["0", "1", "2", "3", "4", "5", "6", "7", "8", "9", ".", ":", "/"]);
const MONEY_PREFIX = new Set(["$", "£", "€", "¥"]);

/** How far apart two numbers may sit and still read as one coordinate pair. */
const MAX_PAIR_GAP = 40;
/** Characters of context searched before the first number for a geo keyword. */
const KEYWORD_LOOKBACK = 64;

interface Candidate {
  start: number;
  end: number;
  value: number;
  fractionDigits: number;
}

function decimalCandidates(text: string): Candidate[] {
  const out: Candidate[] = [];
  const re = new RegExp(DECIMAL.source, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    const start = m.index;
    const end = start + m[0].length;
    const prev = start > 0 ? (text[start - 1] ?? "") : "";
    if (FRAGMENT_PREFIX.has(prev)) continue;
    if (MONEY_PREFIX.has(prev)) continue;
    if (UNIT_SUFFIX.test(text.slice(end, end + 8))) continue;
    const fraction = m[0].split(".")[1] ?? "";
    out.push({
      start,
      end,
      value: Number(m[0]),
      fractionDigits: fraction.length,
    });
  }
  return out;
}

/**
 * Coordinate pairs. Two decimals sitting next to each other, the first inside
 * latitude range and the second inside longitude range.
 *
 * The precision floor is what keeps prices and measurements out. A Places
 * response carries six or seven decimal places; a price carries two. Three is
 * the floor when nothing names the numbers, and one is enough when a latitude
 * or longitude keyword sits immediately before them, which is the pretty
 * printed JSON case where the pair spans two lines.
 */
function latLngHits(text: string): { start: number; end: number }[] {
  const candidates = decimalCandidates(text);
  const hits: { start: number; end: number }[] = [];
  for (let i = 0; i + 1 < candidates.length; i += 1) {
    const a = candidates[i];
    const b = candidates[i + 1];
    if (!a || !b) continue;
    const gap = text.slice(a.end, b.start);
    if (gap.length > MAX_PAIR_GAP) continue;
    if (/\d/.test(gap)) continue;
    if ((gap.match(/\n/g) ?? []).length > 1) continue;
    if (Math.abs(a.value) > 90 || Math.abs(b.value) > 180) continue;
    const before = text.slice(Math.max(0, a.start - KEYWORD_LOOKBACK), a.start);
    const named = GEO_KEYWORD.test(before) || GEO_KEYWORD.test(gap);
    const floor = named ? 1 : 3;
    if (a.fractionDigits < floor || b.fractionDigits < floor) continue;
    hits.push({ start: a.start, end: b.end });
  }
  return hits;
}

function lineOf(text: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset; i += 1) {
    if (text[i] === "\n") line += 1;
  }
  return line;
}

function excerptOf(text: string, start: number, end: number): string {
  const raw = text.slice(start, end).replace(/\s+/g, " ").trim();
  return raw.length > 72 ? `${raw.slice(0, 69)}...` : raw;
}

/** Scan one file's text. `file` is used only for reporting. */
export function scanText(text: string, file: string): MapsContentHit[] {
  const hits: MapsContentHit[] = [];
  for (const pattern of LITERAL_PATTERNS) {
    const re = new RegExp(pattern.re.source, pattern.re.flags);
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      hits.push({
        file,
        line: lineOf(text, m.index),
        markerClass: pattern.markerClass,
        excerpt: excerptOf(text, m.index, m.index + m[0].length),
      });
      if (m[0].length === 0) re.lastIndex += 1;
    }
  }
  for (const pair of latLngHits(text)) {
    hits.push({
      file,
      line: lineOf(text, pair.start),
      markerClass: "lat_lng_pair",
      excerpt: excerptOf(text, pair.start, pair.end),
    });
  }
  const seen = new Set<string>();
  return hits
    .filter((h) => {
      const key = `${h.line}|${h.markerClass}|${h.excerpt}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((x, y) => x.line - y.line || x.markerClass.localeCompare(y.markerClass));
}

function walk(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full, out);
    } else if (entry.isFile()) {
      out.push(full);
    }
  }
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Scan every file under `root`, recursively, whatever the extension. A missing
 * root returns no hits, because `out/handoff/` is gitignored and absent on a
 * fresh clone. Files holding a NUL byte are treated as binary and skipped;
 * nothing the handoff channel or a fixture recording writes is binary.
 */
export function scanTree(root: string, base = process.cwd()): MapsContentHit[] {
  if (!exists(root)) return [];
  const files: string[] = [];
  walk(root, files);
  files.sort();
  const hits: MapsContentHit[] = [];
  for (const full of files) {
    const buf = readFileSync(full);
    if (buf.includes(0)) continue;
    const shown = relative(base, full).split(sep).join("/");
    hits.push(...scanText(buf.toString("utf8"), shown));
  }
  return hits;
}

/** The failure message. Names the file, the line, the class, the why, and the invariants. */
export function formatHits(hits: MapsContentHit[]): string {
  const lines = [
    `Google Maps content markers found in ${hits.length === 1 ? "1 place" : `${hits.length} places`} they must never reach:`,
    "",
  ];
  for (const hit of hits) {
    lines.push(`  ${hit.file}:${hit.line}  [${hit.markerClass}]  ${hit.excerpt}`);
    lines.push(`    ${WHY[hit.markerClass]}`);
  }
  lines.push("");
  lines.push(`  ${CITATION}`);
  lines.push(
    "  Remove the value. Do not redact it in place: a fixture is committed and git keeps the history.",
  );
  return lines.join("\n");
}
