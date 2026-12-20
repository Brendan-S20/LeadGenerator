import { servedVersionFacts } from "@/app/_lib/sites/published-facts";
import { normalizeState, type UsStateCode } from "@/lib/geo/us-states";
import { clearHourRanges, clockTime } from "@/lib/render/html";
import type { BusinessFacts } from "@/lib/schemas/site";

/**
 * Issue #487, Dec 10 target map: an auto repair town page may say "open now",
 * "only when hours are real". Added to the page as it is served, never stored,
 * because it is true for minutes and a stored page is not.
 *
 * It shows only when every part holds, and shows nothing otherwise:
 * - the page is a town page whose near-me paragraph names an auto repair shop;
 * - the owner's hours for today are one or more clear 24 hour ranges
 *   (`clearHourRanges`: "by appointment", "closed" and half-readable days give nothing);
 * - the state on record is one with a single time zone, so the local time is
 *   known rather than assumed (Michigan, minus the Upper Peninsula zips, is
 *   the one split state allowed, as it is the launch market);
 * - the time is inside a range and at least CLOSING_MARGIN_MIN before it ends.
 *   The published page is edge cached for up to 2 minutes (`tenant-cache.ts`),
 *   so a margin past that keeps a cached line from outliving the hours.
 */
export const CLOSING_MARGIN_MIN = 5;

const ET = "America/New_York";
const CT = "America/Chicago";
const MT = "America/Denver";
const PT = "America/Los_Angeles";
const ZONE: Readonly<Record<string, string>> = {
  CT: ET, DE: ET, DC: ET, GA: ET, ME: ET, MD: ET, MA: ET, NH: ET, NJ: ET, NY: ET, NC: ET, OH: ET, PA: ET, RI: ET, SC: ET, VT: ET, VA: ET, WV: ET,
  AL: CT, AR: CT, IL: CT, IA: CT, LA: CT, MN: CT, MS: CT, MO: CT, OK: CT, WI: CT,
  CO: MT, MT: MT, NM: MT, UT: MT, WY: MT,
  CA: PT, WA: PT,
};

/** The IANA zone the business's own state and zip put it in, or null when that is not certain. */
export function knownZone(facts: Pick<BusinessFacts, "region" | "postalCode">): string | null {
  const state: UsStateCode | null = normalizeState(facts.region);
  if (!state) return null;
  if (state === "MI") {
    const zip = (facts.postalCode ?? "").trim();
    // Zips 498 and 499 are the Upper Peninsula, which has Central time counties.
    return /^4[89]\d{3}/.test(zip) && !/^49[89]/.test(zip) ? "America/Detroit" : null;
  }
  return ZONE[state] ?? null;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** "5 pm" when the business is open now with at least the margin left today, else null. */
export function openUntil(facts: Pick<BusinessFacts, "region" | "postalCode" | "hours">, now: Date): string | null {
  const zone = knownZone(facts);
  if (!zone || !facts.hours) return null;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const day = get("weekday").slice(0, 3).toLowerCase();
  if (!DAYS.includes(day)) return null;
  const minute = Number(get("hour")) * 60 + Number(get("minute"));
  const entry = Object.entries(facts.hours).filter(([k]) => k.toLowerCase() === day);
  if (entry.length !== 1) return null;
  const ranges = clearHourRanges(entry[0]![1]);
  if (!ranges) return null;
  for (const r of ranges) {
    const open = r.oh * 60 + r.om;
    const close = r.ch * 60 + r.cm;
    if (close <= open) return null; // an overnight shift is not read
    if (minute >= open && minute <= close - CLOSING_MARGIN_MIN) return clockTime(r.ch, r.cm);
  }
  return null;
}

/** The sentence added to the near-me paragraph. */
export const openNowLine = (until: string): string => `Open now until ${until}.`;

const NEAR_ME_END = /( is an auto repair shop in [^<]*?\. Call us to set up a visit\.)(<\/p>)/;

/**
 * The town page with the line added to its near-me paragraph, or unchanged.
 * Never throws: a failed read serves the page as it was.
 */
export async function serveWithOpenNow(
  html: string,
  slug: string,
  activePath: string,
  now: Date = new Date(),
  read: (slug: string) => Promise<BusinessFacts | null> = servedVersionFacts,
): Promise<string> {
  if (!activePath.startsWith("/areas/") || !NEAR_ME_END.test(html)) return html;
  try {
    const facts = await read(slug);
    if (!facts || facts.sample === true) return html;
    const until = openUntil(facts, now);
    return until ? html.replace(NEAR_ME_END, `$1 ${openNowLine(until)}$2`) : html;
  } catch {
    return html;
  }
}
