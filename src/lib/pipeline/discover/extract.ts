import {
  DAYS,
  FactCandidate,
  isRefusalReason,
  US_REGIONS,
  type Day,
  type ExtractionMethod,
  type FactField,
  type HoursValue,
  type Refusal,
  type RefusalReason,
} from "@/lib/schemas/discover";
import { anchors, elementsWithToken, jsonLdBlocks, metaContent, squash, textLines, titleText } from "./html";
import { loggedPath } from "./fetcher";
import { classifyPath } from "./targets";

/**
 * Atomic fact extraction. INV-23.
 *
 * The public surface returns `FactCandidate[]` and nothing else, and every
 * record in it has been through `FactCandidate.safeParse`. That is the
 * structural half of "extracts facts, never phrasing": whatever the readers
 * below find, it reaches a caller only if the schema admits it, and the schema
 * has no field that can hold a sentence. A refusal is logged by field, method,
 * path and reason code, never by value, because a refused value is somebody's
 * phrasing.
 *
 * Order of trust. Structured signals first: schema.org JSON-LD for a business,
 * microdata and microformat address markup, `tel:` and `mailto:` links, and the
 * site's own name in `og:site_name`. Then conservative patterns: a formatted
 * phone number, a full street-city-state-ZIP address, opening hours written as
 * days and times, and values sitting immediately after an explicit label
 * ("License #", "Established", "Service area:"). Nothing is inferred and
 * nothing is completed. No model is called anywhere in this module or its
 * callers: a fact the parser cannot find with confidence is absent, and under
 * INV-9 absence is correct and invention is not.
 */

export interface RawCandidate {
  field: FactField;
  value: unknown;
  method: ExtractionMethod;
}

export interface PageInput {
  url: string;
  html: string;
  isHome: boolean;
}

/* -------------------------------------------------------------------------- */
/* Normalizers. They reshape, never invent: garbage in stays garbage and fails */
/* the schema.                                                                 */
/* -------------------------------------------------------------------------- */

export function phoneDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

function emailFrom(raw: string): string {
  let v = raw.replace(/^mailto:/i, "").split("?")[0] ?? "";
  try {
    v = decodeURIComponent(v);
  } catch {
    // leave it; the schema decides
  }
  return v.trim().toLowerCase();
}

const REGION_NAMES: Record<string, string> = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO",
  connecticut: "CT", delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA",
  hawaii: "HI", idaho: "ID", illinois: "IL", indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY",
  louisiana: "LA", maine: "ME", maryland: "MD", massachusetts: "MA", michigan: "MI", minnesota: "MN",
  mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE", nevada: "NV",
  "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY",
  "north carolina": "NC", "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR",
  pennsylvania: "PA", "rhode island": "RI", "south carolina": "SC", "south dakota": "SD",
  tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA", washington: "WA",
  "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};

function regionFrom(raw: string): string {
  const v = squash(raw);
  const upper = v.toUpperCase();
  if ((US_REGIONS as readonly string[]).includes(upper)) return upper;
  return REGION_NAMES[v.toLowerCase()] ?? v;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** "8am", "8:30 p.m.", "17:00", "08:00:00" to "HH:MM". Null when ambiguous or impossible. */
function clock(hour: number, minute: number, meridiem: string | undefined): string | null {
  let h = hour;
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    const pm = meridiem.toLowerCase() === "p";
    h = pm ? (h === 12 ? 12 : h + 12) : h === 12 ? 0 : h;
  }
  if (h > 24 || minute > 59 || (h === 24 && minute !== 0)) return null;
  return `${pad(h)}:${pad(minute)}`;
}

function isoClock(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(raw.trim());
  if (!m) return null;
  return clock(Number(m[1]), Number(m[2]), undefined);
}

function dayIndex(token: string): number {
  const t = token.toLowerCase().replace(/^https?:\/\/schema\.org\//, "").slice(0, 2);
  return ["mo", "tu", "we", "th", "fr", "sa", "su"].indexOf(t);
}

function dayRange(a: number, b: number): Day[] {
  const out: Day[] = [];
  for (let i = a; ; i = (i + 1) % 7) {
    const d = DAYS[i];
    if (d) out.push(d);
    if (i === b || out.length >= 7) break;
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* JSON-LD                                                                     */
/* -------------------------------------------------------------------------- */

type Json = Record<string, unknown>;

function isObject(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
}

function strings(v: unknown): string[] {
  return asArray(v).filter((x): x is string => typeof x === "string").map(squash);
}

/**
 * Types that describe a business. schema.org has hundreds of LocalBusiness
 * subtypes; the suffixes catch them without listing each. WebSite, WebPage,
 * Person, BreadcrumbList and friends are deliberately not matched.
 */
const BUSINESS_TYPE =
  /^(?:LocalBusiness|Organization|Organisation|Corporation|Plumber|Electrician|Locksmith|Dentist|Physician|Attorney|Notary|Florist|Bakery|Winery|Brewery|Library)$|(?:Business|Contractor|Store|Service|Shop|Dealer|Repair|Agency|Office|Clinic|Restaurant|Center|Company)$/;

function isBusinessNode(node: Json): boolean {
  return strings(node["@type"]).some((t) => BUSINESS_TYPE.test(t.replace(/^https?:\/\/schema\.org\//, "")));
}

function businessNodes(blocks: unknown[]): Json[] {
  const out: Json[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 3) return;
    for (const item of asArray(v)) {
      if (!isObject(item)) continue;
      if (isBusinessNode(item)) out.push(item);
      if (item["@graph"] !== undefined) visit(item["@graph"], depth + 1);
    }
  };
  visit(blocks, 0);
  return out;
}

function hoursFromSpec(spec: unknown): HoursValue[] {
  const out: HoursValue[] = [];
  for (const s of asArray(spec)) {
    if (!isObject(s)) continue;
    const days = strings(s.dayOfWeek)
      .map(dayIndex)
      .filter((i) => i >= 0)
      .map((i) => DAYS[i] as Day);
    const opens = isoClock(s.opens);
    const closes = isoClock(s.closes);
    if (days.length === 0 || !opens || !closes) continue;
    out.push({ days: Array.from(new Set(days)), opens, closes });
  }
  return out;
}

/** schema.org `openingHours` text form: "Mo-Fr 08:00-17:00", "Sa 09:00-13:00". */
function hoursFromOpeningHours(value: unknown): HoursValue[] {
  const out: HoursValue[] = [];
  for (const entry of strings(value)) {
    const m = /^([A-Za-z,\- ]+?)\s+(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(entry);
    if (!m) continue;
    const days: Day[] = [];
    for (const part of (m[1] ?? "").split(",")) {
      const [a, b] = part.split("-").map((p) => dayIndex(p.trim()));
      if (a === undefined || a < 0) continue;
      if (b !== undefined && b >= 0) days.push(...dayRange(a, b));
      else days.push(DAYS[a] as Day);
    }
    const opens = isoClock(m[2]);
    const closes = isoClock(m[3]);
    if (days.length > 0 && opens && closes) out.push({ days: Array.from(new Set(days)), opens, closes });
  }
  return out;
}

function namesOf(v: unknown): string[] {
  const out: string[] = [];
  for (const item of asArray(v)) {
    if (typeof item === "string") out.push(squash(item));
    else if (isObject(item) && typeof item.name === "string") out.push(squash(item.name));
  }
  return out;
}

function servicesFromNode(node: Json): string[] {
  const out: string[] = [];
  const catalog = node.hasOfferCatalog;
  for (const cat of asArray(catalog)) {
    if (!isObject(cat)) continue;
    for (const el of asArray(cat.itemListElement)) {
      if (!isObject(el)) continue;
      const offered = el.itemOffered;
      if (isObject(offered) && typeof offered.name === "string") out.push(squash(offered.name));
      else if (typeof el.name === "string") out.push(squash(el.name));
    }
  }
  for (const offer of asArray(node.makesOffer)) {
    if (isObject(offer) && isObject(offer.itemOffered) && typeof offer.itemOffered.name === "string") {
      out.push(squash(offer.itemOffered.name));
    }
  }
  return out;
}

function fromJsonLd(html: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  const push = (field: FactField, value: unknown) => out.push({ field, value, method: "json_ld" });
  for (const node of businessNodes(jsonLdBlocks(html))) {
    for (const name of strings(node.name)) push("displayName", name);
    for (const tel of strings(node.telephone)) push("phone", phoneDigits(tel));
    for (const email of strings(node.email)) push("email", emailFrom(email));
    for (const addr of asArray(node.address)) {
      if (!isObject(addr)) continue;
      for (const s of strings(addr.streetAddress)) push("street", s);
      for (const s of strings(addr.addressLocality)) push("city", s);
      for (const s of strings(addr.addressRegion)) push("region", regionFrom(s));
      for (const s of strings(addr.postalCode)) push("postalCode", s);
    }
    for (const h of hoursFromSpec(node.openingHoursSpecification)) push("hours", h);
    for (const h of hoursFromOpeningHours(node.openingHours)) push("hours", h);
    for (const d of strings(node.foundingDate)) {
      const m = /^(\d{4})(?:-\d{2}(?:-\d{2})?)?$/.exec(d);
      if (m) push("foundedYear", Number(m[1]));
    }
    for (const area of namesOf(node.areaServed)) {
      for (const part of area.split(",")) push("serviceArea", squash(part));
    }
    for (const s of servicesFromNode(node)) push("services", s);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Microdata, microformats, links, meta                                        */
/* -------------------------------------------------------------------------- */

function fromMarkup(html: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  const pairs: Array<[FactField, "itemprop" | "class", string, ExtractionMethod, (s: string) => unknown]> = [
    ["street", "itemprop", "streetAddress", "microdata", (s) => s],
    ["city", "itemprop", "addressLocality", "microdata", (s) => s],
    ["region", "itemprop", "addressRegion", "microdata", regionFrom],
    ["postalCode", "itemprop", "postalCode", "microdata", (s) => s],
    ["phone", "itemprop", "telephone", "microdata", phoneDigits],
    ["email", "itemprop", "email", "microdata", emailFrom],
    ["street", "class", "p-street-address", "microformat", (s) => s],
    ["city", "class", "p-locality", "microformat", (s) => s],
    ["region", "class", "p-region", "microformat", regionFrom],
    ["postalCode", "class", "p-postal-code", "microformat", (s) => s],
    ["phone", "class", "p-tel", "microformat", phoneDigits],
  ];
  for (const [field, attrName, token, method, norm] of pairs) {
    for (const text of elementsWithToken(html, attrName, token)) {
      out.push({ field, value: norm(text), method });
    }
  }
  return out;
}

function fromLinks(html: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  for (const a of anchors(html)) {
    if (/^tel:/i.test(a.href)) out.push({ field: "phone", value: phoneDigits(a.href), method: "tel_link" });
    else if (/^mailto:/i.test(a.href)) out.push({ field: "email", value: emailFrom(a.href), method: "mailto_link" });
  }
  return out;
}

/**
 * Anchor text that is a label for a link rather than a name for a service.
 * Filtered before the schema sees it, because "Learn More" is a perfectly
 * well-formed short phrase and is not a service.
 */
const GENERIC_LINK_TEXT =
  /^(?:learn more|read more|more|see more|view more|view all|see all|details|more info|click here|get started|services|all services|our services|home|back|next|previous)$/i;

function fromServiceLinks(html: string, pageUrl: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  const base = new URL(pageUrl);
  for (const a of anchors(html)) {
    let target: URL;
    try {
      target = new URL(a.href, base);
    } catch {
      continue;
    }
    if (target.host !== base.host) continue;
    // A link to a services hub's direct child names a service in its text.
    // The same classifier that decides which pages the crawl visits decides
    // which links count, so the two can never disagree.
    if (classifyPath(target.pathname) !== "service_child") continue;
    if (!a.text || GENERIC_LINK_TEXT.test(a.text)) continue;
    out.push({ field: "services", value: a.text, method: "nav_link" });
  }
  return out;
}

/** Title segments that name a page, not a business. */
const GENERIC_TITLE_SEGMENT = /^(?:home|homepage|home page|welcome|about|about us|contact|contact us|services|our services|index)$/i;

function fromMeta(html: string, isHome: boolean): RawCandidate[] {
  const out: RawCandidate[] = [];
  const site = metaContent(html, "og:site_name");
  if (site) out.push({ field: "displayName", value: site, method: "site_name_meta" });
  if (isHome) {
    const title = titleText(html);
    if (title) {
      // Only when exactly one segment survives: "Home | Lakeshore Roofing" is a
      // name, "Roof Repair in Warren | Lakeshore Roofing" is not confident.
      const segments = title.split(/\s+[|\-:]\s+/).map(squash).filter((s) => s && !GENERIC_TITLE_SEGMENT.test(s));
      if (segments.length === 1) out.push({ field: "displayName", value: segments[0], method: "title" });
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Patterns over visible text                                                  */
/* -------------------------------------------------------------------------- */

const PHONE_IN_TEXT = /(?<![\d-])(?:\+?1[\s.-]?)?\(?([2-9]\d{2})(?:\)\s?|[\s.-])([2-9]\d{2})[\s.-](\d{4})(?![\d-])/g;

const STREET_SUFFIX =
  "(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Dr|Drive|Ln|Lane|Ct|Court|Hwy|Highway|Way|Pkwy|Parkway|Pl|Place|Ter|Terrace|Cir|Circle|Trl|Trail)";
const ADDRESS_IN_TEXT = new RegExp(
  `(\\d{1,6}[A-Za-z]?\\s+(?:[NSEW]\\.?\\s+)?[A-Z0-9][\\w.' -]{0,40}?\\s${STREET_SUFFIX}\\.?(?:,?\\s+(?:Suite|Ste\\.?|Unit|#)\\s*[\\w-]+)?)\\s*,?\\s+([A-Z][A-Za-z.' -]{1,30}?)\\s*,\\s*([A-Z]{2})\\s+(\\d{5}(?:-\\d{4})?)\\b`,
  "g",
);

const DAY = "(mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\\.?";
const TIME = "(\\d{1,2})(?::(\\d{2}))?\\s*(?:([ap])\\.?\\s?m\\.?)?";
const HOURS_IN_TEXT = new RegExp(
  `\\b${DAY}(?:\\s*(?:-|to|through|thru)\\s*${DAY})?\\s*:?\\s*${TIME}\\s*(?:-|to|until)\\s*${TIME}`,
  "gi",
);

const LICENSE_IN_TEXT =
  /\b(?:licen[cs]e|lic\.?)(?![a-z])\s*(?:number|no\.?|num\.?)?\s*[:#]?\s*#?\s*([A-Z0-9][A-Z0-9-]{3,19})\b/gi;

const FOUNDED_IN_TEXT = /\b(?:established|est\.?|founded)\s*(?:in\s+)?((?:18|19|20)\d{2})\b/gi;

const SERVICE_AREA_LABEL = /^(?:service areas?|areas served|areas we serve|serving)\s*:\s*(.+)$/i;
const SERVICES_LABEL = /^(?:services|services offered)\s*:\s*(.+)$/i;
const NOT_A_PLACE = /\b(?:area|areas|surrounding|nearby|more|etc|region|communities)\b/i;

/** Split a labelled list. Places also split on "and"; services never do, so "Heating and Cooling" survives. */
function listItems(text: string, splitOnAnd: boolean): string[] {
  return text
    .split(splitOnAnd ? /,|;|\||\band\b/i : /,|;|\|/)
    .map(squash)
    .map((s) => s.replace(/\.$/, ""))
    .filter((s) => s.length > 0);
}

function hoursFromText(line: string): HoursValue[] {
  const out: HoursValue[] = [];
  const re = new RegExp(HOURS_IN_TEXT.source, HOURS_IN_TEXT.flags);
  let m: RegExpExecArray | null;
  while ((m = re.exec(line)) !== null) {
    const a = dayIndex(m[1] ?? "");
    const b = m[2] ? dayIndex(m[2]) : a;
    const mer1 = m[5];
    const mer2 = m[8];
    const hasMinutes = m[4] !== undefined && m[7] !== undefined;
    // Both times carry a meridiem, or both are written as 24 hour clock times.
    // "8-5" is ambiguous and is skipped rather than guessed.
    if (!((mer1 && mer2) || (!mer1 && !mer2 && hasMinutes))) continue;
    const opens = clock(Number(m[3]), Number(m[4] ?? 0), mer1);
    const closes = clock(Number(m[6]), Number(m[7] ?? 0), mer2);
    if (a < 0 || b < 0 || !opens || !closes) continue;
    out.push({ days: dayRange(a, b), opens, closes });
  }
  return out;
}

function fromText(html: string): RawCandidate[] {
  const out: RawCandidate[] = [];
  const lines = textLines(html);
  const windows = [...lines, ...lines.slice(1).map((l, i) => `${lines[i]}, ${l}`)];

  for (const line of lines) {
    const phone = new RegExp(PHONE_IN_TEXT.source, "g");
    let m: RegExpExecArray | null;
    while ((m = phone.exec(line)) !== null) {
      const before = line.slice(Math.max(0, m.index - 16), m.index);
      if (/\bfax\b|\blic/i.test(before)) continue;
      out.push({ field: "phone", value: `${m[1]}${m[2]}${m[3]}`, method: "phone_pattern" });
    }

    for (const h of hoursFromText(line)) out.push({ field: "hours", value: h, method: "labelled_text" });

    const lic = new RegExp(LICENSE_IN_TEXT.source, LICENSE_IN_TEXT.flags);
    while ((m = lic.exec(line)) !== null) {
      out.push({ field: "licenseNumbers", value: (m[1] ?? "").toUpperCase(), method: "labelled_text" });
    }

    const founded = new RegExp(FOUNDED_IN_TEXT.source, FOUNDED_IN_TEXT.flags);
    while ((m = founded.exec(line)) !== null) {
      out.push({ field: "foundedYear", value: Number(m[1]), method: "labelled_text" });
    }

    const area = SERVICE_AREA_LABEL.exec(line);
    if (area) {
      for (const place of listItems(area[1] ?? "", true)) {
        if (!NOT_A_PLACE.test(place)) out.push({ field: "serviceArea", value: place, method: "labelled_text" });
      }
    }

    const services = SERVICES_LABEL.exec(line);
    if (services) {
      for (const s of listItems(services[1] ?? "", false)) out.push({ field: "services", value: s, method: "labelled_text" });
    }
  }

  const seenAddress = new Set<string>();
  for (const w of windows) {
    const re = new RegExp(ADDRESS_IN_TEXT.source, "g");
    let m: RegExpExecArray | null;
    while ((m = re.exec(w)) !== null) {
      const key = m.slice(1, 5).join("|");
      if (seenAddress.has(key)) continue;
      seenAddress.add(key);
      out.push({ field: "street", value: squash(m[1] ?? ""), method: "address_pattern" });
      out.push({ field: "city", value: squash(m[2] ?? ""), method: "address_pattern" });
      out.push({ field: "region", value: regionFrom(m[3] ?? ""), method: "address_pattern" });
      out.push({ field: "postalCode", value: m[4] ?? "", method: "address_pattern" });
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* Admission and collation                                                     */
/* -------------------------------------------------------------------------- */

/** Every reader's raw output for one page. Internal: nothing outside this module sees an unparsed value. */
function extractRaw(page: PageInput): RawCandidate[] {
  return [
    ...fromJsonLd(page.html),
    ...fromMarkup(page.html),
    ...fromLinks(page.html),
    ...fromMeta(page.html, page.isHome),
    ...fromServiceLinks(page.html, page.url),
    ...fromText(page.html),
  ];
}

export interface PageExtraction {
  candidates: FactCandidate[];
  refusals: Refusal[];
}

export interface Stamp {
  crawledAt: string;
  expiresAt: string;
}

/**
 * The one door. A raw value becomes a `FactCandidate` only by passing the
 * schema; otherwise it becomes a refusal code and the value is dropped here.
 */
export function extractPage(page: PageInput, stamp: Stamp): PageExtraction {
  const candidates: FactCandidate[] = [];
  const refusals: Refusal[] = [];
  const path = loggedPath(new URL(page.url));
  for (const raw of extractRaw(page)) {
    const parsed = FactCandidate.safeParse({
      field: raw.field,
      value: raw.value,
      sourceUrl: page.url,
      crawledAt: stamp.crawledAt,
      expiresAt: stamp.expiresAt,
      source: "own_site",
      method: raw.method,
    });
    if (parsed.success) {
      candidates.push(parsed.data);
      continue;
    }
    const message = parsed.error.issues.find((i) => i.path[0] === "value")?.message ?? "";
    const reason: RefusalReason = isRefusalReason(message) ? message : "format";
    refusals.push({ field: raw.field, method: raw.method, path, reason });
  }
  return { candidates, refusals };
}

const METHOD_RANK: Record<ExtractionMethod, number> = {
  json_ld: 0,
  microdata: 1,
  microformat: 1,
  tel_link: 2,
  mailto_link: 2,
  site_name_meta: 3,
  address_pattern: 4,
  labelled_text: 4,
  nav_link: 4,
  phone_pattern: 5,
  title: 6,
};

/** The identity of a candidate's value, for collation and for announcing each value once. */
export function valueKey(c: FactCandidate): string {
  if (c.field === "hours") return `${c.field}|${[...c.value.days].sort().join(",")}|${c.value.opens}|${c.value.closes}`;
  return `${c.field}|${String(c.value).toLowerCase()}`;
}

/**
 * One candidate per distinct value, keeping the best-ranked source and, among
 * equals, the first seen. Distinct values for one field all survive: two phone
 * numbers or two spellings of a name are for the customer to choose between at
 * CONFIRM, not for this module to guess.
 */
export function collate(candidates: FactCandidate[]): FactCandidate[] {
  const best = new Map<string, FactCandidate>();
  for (const c of candidates) {
    const key = valueKey(c);
    const held = best.get(key);
    if (!held || METHOD_RANK[c.method] < METHOD_RANK[held.method]) best.set(key, c);
  }
  return [...best.values()];
}
