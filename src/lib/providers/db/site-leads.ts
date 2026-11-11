/**
 * The input rules both implementations of `siteLeads` apply before anything is
 * written or read (migration 0025, ADR-0028 decision 4). One set of checks, so
 * the fake and the postgres adapter refuse exactly the same inputs, and the
 * postgres adapter refuses them before a request leaves the process. 0025's
 * CHECKs and trigger stay the backstop.
 *
 * Every refusal is `invalid_request` with a fixed message that names at most
 * a field, never a value: these are a member of the public's own details.
 */

import { LEAD_EXTRA_FIELDS, LEAD_FIELD_SPECS } from "@/lib/schemas/lead";
import { CUSTOM_ORDER_EXTRA_MAX_BYTES, CUSTOM_ORDER_FIELD_SPECS, CUSTOM_ORDER_FILE_COUNT_KEY, CUSTOM_ORDER_MAX_FILES, type CustomOrderFieldKey } from "@/lib/schemas/custom-order";
import { DbError } from "./errors";
import { isValidInstant, SHA256_HEX } from "./rules";
import { SITE_LEAD_MAX_NOTIFY_ATTEMPTS, SITE_LEAD_PACKS, SITE_LEAD_RETENTION_MS, type SiteLeadInsert } from "./types";

export const SITE_LEADS = "site_leads";

/** Characters as Postgres's `length(text)` counts them: code points. */
const chars = (s: string) => [...s].length;
/** Postgres's `btrim(text)` with no second argument trims spaces only. */
const btrim = (s: string) => s.replace(/^ +| +$/g, "");
const hasNul = (s: string) => s.includes("\u0000");

/** A validated insert, with `extra` copied and `purgeAfter` set to receipt plus 180 days. */
export interface ValidSiteLead extends SiteLeadInsert {
  readonly purgeAfter: Date;
}

export function validSiteLead(op: string, lead: SiteLeadInsert): ValidSiteLead {
  const refuse = (field: string): never => {
    throw new DbError("invalid_request", op, {}, `Not a valid request at ${field}.`);
  };
  if (lead === null || typeof lead !== "object") refuse("(root)");
  const allowed = new Set(["pack", "formVersion", "name", "phone", "email", "message", "extra", "receivedAt"]);
  for (const key of Object.keys(lead)) if (!allowed.has(key)) refuse(key);
  if (!(SITE_LEAD_PACKS as readonly string[]).includes(lead.pack)) refuse("pack");
  if (typeof lead.formVersion !== "string" || !SHA256_HEX.test(lead.formVersion)) refuse("formVersion");
  if (typeof lead.name !== "string" || hasNul(lead.name)) refuse("name");
  const name = chars(btrim(lead.name));
  if (name < 1 || name > LEAD_FIELD_SPECS.name.maxLength) refuse("name");
  if (typeof lead.phone !== "string" || hasNul(lead.phone)) refuse("phone");
  const phone = chars(btrim(lead.phone));
  if (phone < 7 || phone > LEAD_FIELD_SPECS.phone.maxLength) refuse("phone");
  if (lead.email !== null && (typeof lead.email !== "string" || hasNul(lead.email) || chars(lead.email) < 3 || chars(lead.email) > LEAD_FIELD_SPECS.email.maxLength)) refuse("email");
  if (lead.message !== null && (typeof lead.message !== "string" || hasNul(lead.message) || chars(lead.message) > LEAD_FIELD_SPECS.message.maxLength)) refuse("message");
  const extra = lead.extra as unknown;
  if (extra === null || typeof extra !== "object" || Array.isArray(extra)) refuse("extra");
  const copied: Record<string, string> = {};
  for (const [key, value] of Object.entries(extra as Record<string, unknown>)) {
    // The pack's extra fields only, each within the form's own limit: well
    // inside 0025's 1 KB jsonb cap, so the cap is never the thing that refuses.
    // An apparel_print request (issue #178) carries the custom order fields
    // and nothing else; every other pack carries LEAD_EXTRA_FIELDS only.
    const max = extraLimit(lead.pack, key);
    if (max === null) refuse("extra");
    if (typeof value !== "string" || hasNul(value) || chars(value) > (max as number)) refuse("extra");
    copied[key] = value as string;
  }
  if (lead.pack === "apparel_print" && Buffer.byteLength(JSON.stringify(copied), "utf8") > CUSTOM_ORDER_EXTRA_MAX_BYTES) refuse("extra");
  if (!(lead.receivedAt instanceof Date) || !isValidInstant(lead.receivedAt)) refuse("receivedAt");
  return { ...lead, extra: copied, purgeAfter: new Date(lead.receivedAt.getTime() + SITE_LEAD_RETENTION_MS) };
}

/** The longest value `key` may hold in `extra` for this pack, or null when the pack carries no such key. */
function extraLimit(pack: string, key: string): number | null {
  if (pack === "apparel_print") {
    if (key === CUSTOM_ORDER_FILE_COUNT_KEY) return String(CUSTOM_ORDER_MAX_FILES).length;
    return Object.prototype.hasOwnProperty.call(CUSTOM_ORDER_FIELD_SPECS, key) ? CUSTOM_ORDER_FIELD_SPECS[key as CustomOrderFieldKey].maxLength : null;
  }
  return (LEAD_EXTRA_FIELDS as readonly string[]).includes(key) ? LEAD_FIELD_SPECS[key as (typeof LEAD_EXTRA_FIELDS)[number]].maxLength : null;
}

/** A time argument, or `invalid_request` naming it. */
export function validInstantArg(op: string, value: unknown, name: string): Date {
  if (!(value instanceof Date) || !isValidInstant(value)) throw new DbError("invalid_request", op, {}, `${name} is not a valid instant.`);
  return value;
}

/** listUndelivered's options, validated: a whole number of attempts from 0 to 0025's ceiling, and a time. */
export function validUndeliveredOpts(op: string, opts: unknown): { maxAttempts: number; receivedBefore: Date } {
  const o = (opts ?? {}) as { maxAttempts?: unknown; receivedBefore?: unknown };
  const max = o.maxAttempts;
  if (typeof max !== "number" || !Number.isInteger(max) || max < 0 || max > SITE_LEAD_MAX_NOTIFY_ATTEMPTS) {
    throw new DbError("invalid_request", op, {}, "maxAttempts is not a whole number from 0 to 10.");
  }
  return { maxAttempts: max, receivedBefore: validInstantArg(op, o.receivedBefore, "receivedBefore") };
}

/** recordAttempt's flag, validated. */
export function validDelivered(op: string, delivered: unknown): boolean {
  if (typeof delivered !== "boolean") throw new DbError("invalid_request", op, {}, "delivered is not true or false.");
  return delivered;
}

/** Postgres answers a uuid in lowercase; any other id can name no row. */
export const LEAD_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** setNotRequest's flag, validated. */
export function validNotRequest(op: string, notRequest: unknown): boolean {
  if (typeof notRequest !== "boolean") throw new DbError("invalid_request", op, {}, "notRequest is not true or false.");
  return notRequest;
}

/** The phone's digits, for matching a requester. */
export const phoneDigits = (s: string) => s.replace(/\D/g, "");
/** An email, trimmed and case-folded, for matching a requester. */
export const emailKey = (s: string) => s.trim().toLowerCase();

/**
 * deleteForRequester's match, validated: a phone with at least one digit, an
 * email that is not blank, or both. Never quoted in an error.
 */
export function validRequesterMatch(op: string, match: unknown): { phone: string | null; email: string | null } {
  const m = (match ?? {}) as { phone?: unknown; email?: unknown };
  if ((m.phone !== undefined && typeof m.phone !== "string") || (m.email !== undefined && typeof m.email !== "string")) {
    throw new DbError("invalid_request", op, {}, "A requester match is a phone, an email, or both, as text.");
  }
  const phone = typeof m.phone === "string" && phoneDigits(m.phone) !== "" ? phoneDigits(m.phone) : null;
  const email = typeof m.email === "string" && emailKey(m.email) !== "" ? emailKey(m.email) : null;
  if (phone === null && email === null) throw new DbError("invalid_request", op, {}, "A requester match needs a phone with a digit or an email.");
  return { phone, email };
}

/** Whether a stored request is from the matched requester. */
export function isRequester(row: { phone: string; email: string | null }, match: { phone: string | null; email: string | null }): boolean {
  return (match.phone !== null && phoneDigits(row.phone) === match.phone) || (match.email !== null && row.email !== null && emailKey(row.email) === match.email);
}
