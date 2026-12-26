import { z } from "zod";
import type { PackId } from "@/lib/industry/packs";
import { US_STATE_CODES, endsWithZip, isStateWithItsOwnZip, stateAfterTown, stateCodeOf, townName, type UsStateCode } from "@/lib/geo/us-states";

export { townName };
import { licenseRuleFor, ruleStateName } from "@/lib/industry/state-rules";
import { checkOwnerStreet } from "@/app/_lib/accounts/owner-street";
import { OWNER_ADDRESS_ERROR_LINES } from "@/app/_lib/accounts/owner-address-copy";

/**
 * The /start form's shape: what a trade owner tells us so ops can build a
 * site from it. ADR-0032 (trade start form).
 *
 * Every field maps to a `business_facts` key or to something ops needs to
 * collect one. Nothing here is a confirmed fact yet: ops still confirms each
 * one before it reaches `business_facts` (ADR-0003, INV-9).
 *
 *   businessName      -> displayName
 *   trade             -> the industry pack (TRADE_PACK)
 *   phone             -> phone
 *   acceptsTexts      -> acceptsTexts ("takes texts, and a person answers them")
 *   website           -> the DISCOVER crawl's start URL, not a fact
 *   city              -> city
 *   state             -> region (two letter code, ADR-0033)
 *   towns             -> serviceArea
 *   services          -> services[].name
 *   hours, emergency  -> hours and responsePromise (trades_emergency requires it)
 *   license           -> licenses[].number (optional, and required only when
 *                        the state has a rule for the trade's pack, today
 *                        Michigan for trades_replacement, R 338.1532(1))
 *   street            -> street (issue #484: optional, and required only when
 *                        that state rule also requires the street address, so a
 *                        Michigan roofing build is not blocked by INV-11
 *                        mi-builder-address before the owner ever reaches /account)
 *
 * Only packs we build for are offered: no medical, legal or insurance.
 *
 * Issue #240 (ADR-0032 decision 1, amended 2026-11-16): one more choice,
 * "Other business", for a business outside the ten. It names no pack and
 * carries a required plain text description, stored in the existing `trade`
 * text column as `other: <description>` (ADR-0032 section 5: `trade` is any
 * non-empty text), so no migration. Ops reads it as "Other business: manual
 * review". Nothing is built, generated, published or charged from it, and
 * `packForTrade` maps it to no pack, so "Create prospect" refuses it.
 */

export const INTAKE_TRADES = [
  { id: "plumbing", label: "Plumbing", pack: "trades_emergency" },
  { id: "drains", label: "Drain cleaning", pack: "trades_emergency" },
  { id: "hvac", label: "Heating and cooling (HVAC)", pack: "trades_emergency" },
  { id: "locksmith", label: "Locksmith", pack: "trades_emergency" },
  { id: "roofing", label: "Roofing", pack: "trades_replacement" },
  { id: "siding", label: "Siding", pack: "trades_replacement" },
  { id: "windows", label: "Windows", pack: "trades_replacement" },
  { id: "remodeling", label: "Remodeling", pack: "trades_replacement" },
  { id: "auto_repair", label: "Auto repair", pack: "auto_marine" },
  { id: "marine", label: "Marine service", pack: "auto_marine" },
] as const satisfies ReadonlyArray<{ id: string; label: string; pack: PackId }>;

export type IntakeTradeId = (typeof INTAKE_TRADES)[number]["id"];

const TRADE_IDS = INTAKE_TRADES.map((t) => t.id) as [IntakeTradeId, ...IntakeTradeId[]];

/** Issue #240: the select's "Other business" choice. Not a trade: it names no pack. */
export const OTHER_TRADE = { id: "other", label: "Other business, tell us what you do" } as const;
export type OtherTradeId = typeof OTHER_TRADE.id;
/** What the select may post. */
export type IntakeTradeChoice = IntakeTradeId | OtherTradeId;
const CHOICE_IDS = [...TRADE_IDS, OTHER_TRADE.id] as [IntakeTradeChoice, ...IntakeTradeChoice[]];

/** How an Other request's `trade` is stored: the prefix, then the owner's own words. */
export const OTHER_TRADE_PREFIX = "other: ";
export type OtherTradeValue = `${typeof OTHER_TRADE_PREFIX}${string}`;
/** What a stored request's `trade` holds: a trade id, or an Other request's prefixed description. */
export type StoredTrade = IntakeTradeId | OtherTradeValue;

/** The label ops reads on an Other request. */
export const OTHER_REVIEW_LABEL = "Other business: manual review";

/** The stored `trade` for an Other request. */
export function otherTradeValue(description: string): OtherTradeValue {
  return `${OTHER_TRADE_PREFIX}${description}`;
}

/** The owner's description when `trade` is an Other request, else null. An empty description is not one. */
export function otherDescription(trade: string | null | undefined): string | null {
  if (typeof trade !== "string" || !trade.startsWith(OTHER_TRADE_PREFIX)) return null;
  const rest = trade.slice(OTHER_TRADE_PREFIX.length).trim();
  return rest.length > 0 ? rest : null;
}

export function isOtherTrade(trade: string | null | undefined): trade is OtherTradeValue {
  return otherDescription(trade) !== null;
}

/**
 * The industry pack for a trade id, or null when the trade is not one we
 * build for. The one trade-to-pack map (issue #221): the intake form, the
 * prospect writer (`tenants.vertical`), the directory and the backfill
 * migration's mirror all read `INTAKE_TRADES`, never a copy of it.
 */
export function packForTrade(trade: string | null | undefined): PackId | null {
  if (typeof trade !== "string") return null;
  return INTAKE_TRADES.find((t) => t.id === trade)?.pack ?? null;
}

export function tradePack(trade: IntakeTradeId): PackId {
  const found = packForTrade(trade);
  if (!found) throw new Error(`unknown trade ${trade}`);
  return found;
}

export function tradeLabel(trade: string): string {
  const other = otherDescription(trade);
  if (other !== null) return `${OTHER_REVIEW_LABEL} (${other})`;
  return INTAKE_TRADES.find((t) => t.id === trade)?.label ?? trade;
}

/** The pack needs hours and an emergency answer before it can publish (`responsePromise`). */
export function tradeNeedsHours(trade: IntakeTradeId): boolean {
  return tradePack(trade) === "trades_emergency";
}

/**
 * The state's rule for this trade's pack, or null. A license number is
 * required only when there is one (ADR-0033, src/lib/industry/state-rules.ts).
 */
export function licenseRuleForTrade(trade: IntakeTradeId, state: string | null | undefined) {
  return licenseRuleFor(state, tradePack(trade));
}

/** The license number is required for this trade in this state. */
export function tradeNeedsLicense(trade: IntakeTradeId, state: string | null | undefined): boolean {
  return licenseRuleForTrade(trade, state) !== null;
}

/** Issue #484: the street address is required for this trade in this state (the rule's `requires` names it). */
export function tradeNeedsStreet(trade: IntakeTradeId, state: string | null | undefined): boolean {
  return licenseRuleForTrade(trade, state)?.requires.includes("streetAddress") ?? false;
}

export const INTAKE_MAX = {
  businessName: 120,
  ownerName: 80,
  email: 254,
  phone: 30,
  website: 200,
  city: 80,
  town: 80,
  towns: 8,
  service: 80,
  services: 10,
  hours: 200,
  license: 60,
  // Issue #484: the same cap as the /account owner address step (STREET_MAX).
  street: 120,
  notes: 600,
  tradeDescription: 200,
} as const;

/** The form's field names, in the order the page draws them. */
export const INTAKE_FIELDS = [
  "businessName",
  "trade",
  "tradeDescription",
  "website",
  "ownerName",
  "email",
  "phone",
  "acceptsTexts",
  "city",
  "state",
  "towns",
  "services",
  "hours",
  "emergency",
  "license",
  "street",
  "notes",
  "consent",
] as const;
export type IntakeField = (typeof INTAKE_FIELDS)[number];

/** Shown when the State select is left on "Pick one". The home waitlist form uses it too. */
export const STATE_ERROR = "Pick your state.";

/** The honeypot. A person never sees it; a form filler fills it. */
export const INTAKE_HONEYPOT = "fax_number";

/** A raw description past this is refused outright, before it is trimmed and checked against `INTAKE_MAX.tradeDescription`. */
const ECHO_MAX_DESCRIPTION = 2000;

const required = (label: string, max: number) =>
  z
    .string({ required_error: `Enter ${label}.` })
    .trim()
    .min(1, `Enter ${label}.`)
    .max(max, `Keep ${label} under ${max} characters.`);

const optional = (label: string, max: number) =>
  z
    .string()
    .trim()
    .max(max, `Keep ${label} under ${max} characters.`)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

/**
 * The services box: trimmed, blanks dropped, duplicates dropped (case blind).
 * Issue #529: the box asks for one service per line, so once it has two or
 * more lines each line is one service and its commas stay ("Leak repair,
 * pipes and fixtures"). A single line typed as a comma list still splits on
 * its commas. A semicolon always splits.
 */
export function splitList(raw: string | undefined): string[] {
  const lines = (raw ?? "").split(/[\r\n;]+/).filter((line) => line.trim().length > 0);
  if (lines.length <= 1) return dedupe(lines.flatMap((line) => line.split(",")).map(dropLeadingAnd));
  // Sentry on #530: a comma at either end of a line is a stray separator, not part of the name.
  return dedupe(lines.map(trimEdgeCommas).map(dropLeadingAnd));
}

/**
 * "A, B, and C": the "and" (or "&") before the last entry joins the list, it
 * is not part of the name. Only at the start of an entry, so "Town and
 * Country" and "Sinks and faucets" stay as typed.
 */
function dropLeadingAnd(part: string): string {
  return clean(part).replace(/^(?:and |& ?)(?=.)/i, "");
}

/**
 * Sentry on #530: strips spaces and commas from both ends with index scans,
 * not an end-anchored regex, which is quadratic on a long run of commas.
 * No lookbehind either (#513: old Safari).
 */
function trimEdgeCommas(line: string): string {
  const edge = (i: number) => line[i] === "," || line.charAt(i).trim() === "";
  let start = 0;
  let end = line.length;
  while (start < end && edge(start)) start += 1;
  while (end > start && edge(end - 1)) end -= 1;
  return line.slice(start, end);
}

/**
 * Issue #522: the towns box asks for the state when it differs from the main
 * city, so "Toledo, OH" is one town, kept as the owner wrote it for ops to
 * read. A two-letter state code (or "OH 43604", "O.H.") after a comma joins
 * the town before it anywhere on a line. A full state name joins only when
 * the line is exactly "Town, State", with or without a ZIP code after the
 * state (issue #926): "Grand Rapids, Wyoming, Kentwood" is three Michigan
 * towns, as before, and two towns that each carry their own ZIP stay two
 * ("Grand Rapids 49503, Wyoming 49509"). On a longer line a full state name
 * joins only when a ZIP code from that state follows it (issue #928):
 * "Olathe, Kansas 66061, Lenexa, Kansas 66215" is two towns, and "Wyoming
 * 49509" is still the Michigan town. Every other comma still splits. Two
 * entries for the same town ("Gary", "Gary, IN") count once. The same name in
 * two states ("Kansas City, KS", "Kansas City, MO") is two towns (issue #924).
 * An "and" that starts an entry is dropped only after the joins are decided,
 * so "Grand Rapids, and Wyoming" is two towns, not a town and its state.
 */
export function splitTowns(raw: string | undefined): string[] {
  const items: string[] = [];
  for (const line of (raw ?? "").split(/[\n;]+/)) {
    const parts = line.split(",").map(clean).filter((p) => p.length > 0);
    const pairLine = parts.length === 2;
    let i = 0;
    while (i < parts.length) {
      const part = parts[i] ?? "";
      const next = parts[i + 1];
      const twoZips = next !== undefined && endsWithZip(part) && endsWithZip(next);
      const fullName = next !== undefined && !twoZips && (pairLine ? stateAfterTown(next) !== null : isStateWithItsOwnZip(next));
      const joins = next !== undefined && (stateCodeOf(next) !== null || fullName);
      if (joins) {
        items.push(`${dropLeadingAnd(part)}, ${next}`);
        i += 2;
      } else {
        items.push(dropLeadingAnd(part));
        i += 1;
      }
    }
  }
  // Per town name, the states listed so far. A bare name and the first state typed for it are one town.
  const seen = new Map<string, Set<string>>();
  return dedupe(items).filter((town) => {
    const name = townName(town);
    const tail = name === town ? "" : town.slice(town.lastIndexOf(",") + 1);
    const state = stateAfterTown(tail);
    const states = seen.get(name.toLowerCase());
    if (!states) {
      seen.set(name.toLowerCase(), new Set(state ? [state] : []));
      return true;
    }
    if (!state || states.has(state)) return false;
    states.add(state);
    return states.size > 1;
  });
}

function clean(part: string): string {
  return part.trim().replace(/\s+/g, " ");
}

function dedupe(parts: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of parts) {
    const item = clean(part);
    if (item.length === 0) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out;
}

/** Ten digits, or eleven starting with 1. Anything else is not a US business line. */
export function phoneDigits(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return digits;
  if (digits.length === 11 && digits.startsWith("1")) return digits.slice(1);
  return null;
}

/** A bare domain gets https://. Returns null when it is not a web address. */
export function normalizeWebsite(raw: string): string | null {
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".") || url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** Issue #240: shown when "Other business" is picked and the description is empty or blank. */
export const OTHER_DESCRIPTION_ERROR = "Tell us what your business does.";
export const OTHER_DESCRIPTION_PLAIN_ERROR = "Use plain words only, no < or > signs.";

/** One line of plain text: whitespace runs (line breaks too) become one space, then trimmed. */
export function plainLine(raw: string | undefined): string {
  return (raw ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim();
}

export const TradeIntake = z
  .object({
    businessName: required("your business name", INTAKE_MAX.businessName),
    trade: z.enum(CHOICE_IDS, { errorMap: () => ({ message: "Pick your type of business." }) }),
    // Read only when trade is "other"; checked in crossFieldIssues.
    tradeDescription: z.string().max(ECHO_MAX_DESCRIPTION, "That description is too long.").optional(),
    website: optional("the website address", INTAKE_MAX.website),
    ownerName: required("your name", INTAKE_MAX.ownerName),
    email: required("your email", INTAKE_MAX.email).pipe(z.string().email("Enter an email address like name@example.com.")),
    phone: required("your business phone", INTAKE_MAX.phone),
    acceptsTexts: z.boolean(),
    city: required("your main city", INTAKE_MAX.city),
    state: z.enum(US_STATE_CODES, { errorMap: () => ({ message: STATE_ERROR }) }),
    towns: z.string().max(INTAKE_MAX.towns * (INTAKE_MAX.town + 2), "That list is too long.").optional(),
    services: z.string().max(INTAKE_MAX.services * (INTAKE_MAX.service + 2), "That list is too long.").optional(),
    hours: optional("your hours", INTAKE_MAX.hours),
    emergency: z
      .enum(["yes", "no"], { errorMap: () => ({ message: "Pick yes or no." }) })
      .optional(),
    license: optional("the license number", INTAKE_MAX.license),
    street: optional("the street address", INTAKE_MAX.street),
    notes: optional("this note", INTAKE_MAX.notes),
    consent: z.literal(true, { errorMap: () => ({ message: "Tick the box so we can email you about this request." }) }),
  })
  .transform((v, ctx) => {
    for (const issue of crossFieldIssues(v)) ctx.addIssue({ code: "custom", path: [issue.field], message: issue.message });
    const trade: StoredTrade = v.trade === OTHER_TRADE.id ? otherTradeValue(plainLine(v.tradeDescription)) : v.trade;
    return {
      businessName: v.businessName,
      trade,
      website: v.website ? normalizeWebsite(v.website) : null,
      ownerName: v.ownerName,
      email: v.email,
      phone: phoneDigits(v.phone) ?? v.phone,
      acceptsTexts: v.acceptsTexts,
      city: v.city,
      state: v.state,
      towns: splitTowns(v.towns),
      services: splitList(v.services),
      hours: v.hours,
      emergency: v.emergency ?? null,
      license: v.license,
      street: v.street,
      notes: v.notes,
      consentEmail: true as const,
    };
  });

interface CrossFieldInput {
  trade?: IntakeTradeChoice;
  tradeDescription?: string;
  state?: UsStateCode;
  phone?: string;
  website?: string | null;
  towns?: string;
  services?: string;
  hours?: string | null;
  emergency?: string | null;
  license?: string | null;
  street?: string | null;
}

/**
 * The checks that read more than one field or a parsed list. Run inside the
 * schema, and again on the raw values when the base shape fails, so a
 * visitor sees every problem on the first refusal, not one round at a time.
 */
function crossFieldIssues(v: CrossFieldInput): Array<{ field: IntakeField; message: string }> {
  const out: Array<{ field: IntakeField; message: string }> = [];
  if (v.trade === OTHER_TRADE.id) {
    const description = plainLine(v.tradeDescription);
    if (description.length === 0) out.push({ field: "tradeDescription", message: OTHER_DESCRIPTION_ERROR });
    else if (description.length > INTAKE_MAX.tradeDescription) {
      out.push({ field: "tradeDescription", message: `Keep it under ${INTAKE_MAX.tradeDescription} characters.` });
    } else if (/[<>]/.test(description)) out.push({ field: "tradeDescription", message: OTHER_DESCRIPTION_PLAIN_ERROR });
  }
  const phone = v.phone?.trim();
  if (phone && !phoneDigits(phone)) out.push({ field: "phone", message: "Enter a 10 digit phone number." });

  const website = v.website?.trim();
  if (website && !normalizeWebsite(website)) {
    out.push({ field: "website", message: "Enter a web address like yourbusiness.com, or leave it blank." });
  }

  const towns = splitTowns(v.towns);
  if (towns.length > INTAKE_MAX.towns) {
    out.push({ field: "towns", message: `List up to ${INTAKE_MAX.towns} towns.` });
  } else if (towns.some((t) => t.length > INTAKE_MAX.town)) {
    out.push({ field: "towns", message: `Keep each town under ${INTAKE_MAX.town} characters.` });
  }

  const services = splitList(v.services);
  if (services.length === 0) {
    out.push({ field: "services", message: "List at least one service you offer." });
  } else if (services.length > INTAKE_MAX.services) {
    out.push({ field: "services", message: `List up to ${INTAKE_MAX.services} services.` });
  } else if (services.some((s) => s.length > INTAKE_MAX.service)) {
    out.push({ field: "services", message: `Keep each service under ${INTAKE_MAX.service} characters.` });
  }

  const trade = v.trade && v.trade !== OTHER_TRADE.id ? v.trade : undefined;
  if (trade && tradeNeedsHours(trade)) {
    if (!v.hours?.trim()) out.push({ field: "hours", message: "Tell us when you answer calls. Your site has to say it." });
    if (!v.emergency) out.push({ field: "emergency", message: "Tell us if you take emergency calls." });
  }
  if (trade && v.state && tradeNeedsLicense(trade, v.state) && !v.license?.trim()) {
    out.push({ field: "license", message: `Enter your license number. ${ruleStateName(v.state)} requires it on your site.` });
  }
  if (trade && v.state && tradeNeedsStreet(trade, v.state) && !v.street?.trim()) {
    out.push({ field: "street", message: `Enter your business street address. ${ruleStateName(v.state)} requires it on your site.` });
  } else if (v.street?.trim()) {
    // Sentry on #488: a typed street gets the /account step's own check (no PO box, no phone
    // number alone), because the site prints it as the business address.
    const street = checkOwnerStreet(v.street);
    if (!street.ok) out.push({ field: "street", message: OWNER_ADDRESS_ERROR_LINES[street.error] });
  }
  return out;
}

function isTrade(v: string | undefined): v is IntakeTradeChoice {
  return v !== undefined && (CHOICE_IDS as readonly string[]).includes(v);
}

function isState(v: string | undefined): v is UsStateCode {
  return v !== undefined && (US_STATE_CODES as readonly string[]).includes(v);
}

export type TradeIntakeData = z.output<typeof TradeIntake>;

/** What the visitor typed, as strings, so a refused form comes back filled in. */
export type IntakeValues = Partial<Record<IntakeField, string>>;
export type IntakeErrors = Partial<Record<IntakeField, string>>;

export type IntakeParse =
  | { kind: "valid"; data: TradeIntakeData }
  | { kind: "invalid"; errors: IntakeErrors; values: IntakeValues }
  | { kind: "honeypot" };

/** The longest a single raw value may be before we stop reading it into the echo. */
const ECHO_MAX = 2000;

/**
 * A posted textarea sends each line break as CRLF, but the box's `maxlength`
 * counts it as one character. Read it back as LF so both count the same.
 */
function text(form: FormData, name: string): string | undefined {
  const v = form.get(name);
  return typeof v === "string" ? v.replace(/\r\n/g, "\n") : undefined;
}

/** The form's own fields as typed, each capped, for drawing a refused form again. */
export function intakeValues(form: FormData): IntakeValues {
  const values: IntakeValues = {};
  for (const field of INTAKE_FIELDS) {
    const v = text(form, field);
    if (v !== undefined) values[field] = v.slice(0, ECHO_MAX);
  }
  return values;
}

/**
 * Reads a posted form. A filled honeypot is reported as such and nothing
 * else is read. A refusal carries the first message per field and the typed
 * values (capped) so the page can draw them again.
 */
export function parseIntakeForm(form: FormData): IntakeParse {
  if ((text(form, INTAKE_HONEYPOT) ?? "").trim() !== "") return { kind: "honeypot" };
  const values = intakeValues(form);

  const raw = {
    businessName: text(form, "businessName"),
    trade: text(form, "trade") || undefined,
    tradeDescription: text(form, "tradeDescription"),
    website: text(form, "website"),
    ownerName: text(form, "ownerName"),
    email: text(form, "email"),
    phone: text(form, "phone"),
    acceptsTexts: text(form, "acceptsTexts") === "on",
    city: text(form, "city"),
    state: text(form, "state") || undefined,
    towns: text(form, "towns"),
    services: text(form, "services"),
    hours: text(form, "hours"),
    emergency: text(form, "emergency") || undefined,
    license: text(form, "license"),
    street: text(form, "street"),
    notes: text(form, "notes"),
    consent: text(form, "consent") === "on",
  };
  const parsed = TradeIntake.safeParse(raw);
  if (parsed.success) return { kind: "valid", data: parsed.data };

  const errors: IntakeErrors = {};
  for (const issue of parsed.error.issues) {
    const field = issue.path[0];
    if (typeof field === "string" && (INTAKE_FIELDS as readonly string[]).includes(field)) {
      const key = field as IntakeField;
      if (!errors[key]) errors[key] = issue.message;
    }
  }
  // The base shape failed, so the schema's own cross-field pass never ran.
  const crossField = crossFieldIssues({
    ...raw,
    trade: isTrade(raw.trade) ? raw.trade : undefined,
    state: isState(raw.state) ? raw.state : undefined,
  });
  for (const issue of crossField) {
    if (!errors[issue.field]) errors[issue.field] = issue.message;
  }
  return { kind: "invalid", errors, values };
}
