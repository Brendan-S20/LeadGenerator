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
import { DbError } from "./errors";
import { isValidInstant, SHA256_HEX } from "./rules";
import { SITE_LEAD_PACKS, SITE_LEAD_RETENTION_MS, type SiteLeadInsert } from "./types";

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
    if (!(LEAD_EXTRA_FIELDS as readonly string[]).includes(key)) refuse("extra");
    const spec = LEAD_FIELD_SPECS[key as (typeof LEAD_EXTRA_FIELDS)[number]];
    if (typeof value !== "string" || hasNul(value) || chars(value) > spec.maxLength) refuse("extra");
    copied[key] = value as string;
  }
  if (!(lead.receivedAt instanceof Date) || !isValidInstant(lead.receivedAt)) refuse("receivedAt");
  return { ...lead, extra: copied, purgeAfter: new Date(lead.receivedAt.getTime() + SITE_LEAD_RETENTION_MS) };
}

/** A time argument, or `invalid_request` naming it. */
export function validInstantArg(op: string, value: unknown, name: string): Date {
  if (!(value instanceof Date) || !isValidInstant(value)) throw new DbError("invalid_request", op, {}, `${name} is not a valid instant.`);
  return value;
}
