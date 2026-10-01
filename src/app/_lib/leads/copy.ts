import { createHash } from "node:crypto";
import type { PackId } from "@/lib/industry/packs";
import type { LeadFieldKey } from "./contract";

/**
 * PENDING COPY. Every string in this file is a platform placeholder, NOT
 * approved words. Growth drafts and compliance pins the consent line (LF2),
 * the sent and not-sent pages (LF9), the field labels, and the owner's count
 * line (ADR-0028 decision 8); the designer draws the pages in
 * `src/lib/render`. Each placeholder here is replaced by the pinned constant
 * in the commit that lands it.
 *
 * None of it can render while the switch is off: the sent and not-sent pages
 * answer only a post to a LIVE form (`handler.ts` 404s before reading the
 * body otherwise), and the count renders only under `ownerLeadCountVisible`,
 * which needs LEAD_FORM_ENABLED. No line here states a reply time, a volume, a
 * rate or anything outside the business's own record (LF9, LF10).
 */

/** PENDING (growth, LF2): the consent line beside the button. Its hash is part of `form_version`. */
export const PENDING_CONSENT_LINE =
  "PENDING: the consent line (LF2). Your details go to the business so they can call, text or email you about this request.";

/** PENDING (growth): field labels. */
export const PENDING_FIELD_LABELS: Readonly<Record<LeadFieldKey, string>> = {
  name: "Name",
  phone: "Phone",
  email: "Email (optional)",
  message: "What do you need? (optional)",
  town_or_zip: "Town or ZIP (optional)",
  vehicle: "Year, make and model (optional)",
};

/** PENDING (growth, ADR-0028 decision 8): the owner's count on /account. Count only; no benchmark, trend or value. */
export const LEAD_COUNT_PENDING = {
  heading: "Requests from your website",
  note: "PENDING copy. Form requests only, not phone calls. Weeks start on Monday.",
  weekOf: (label: string) => `Week of ${label}`,
} as const;

/** Markers the tests find the two result pages by. */
export const SENT_MARKER = 'data-nl-lead-result="sent"';
export const NOT_SENT_MARKER = 'data-nl-lead-result="not_sent"';

/**
 * `form_version`: the sha256 of what the visitor saw, the pack, its fields,
 * their labels and the consent line (decision 4). It changes whenever any of
 * them changes, so a stored request records which words it was given under.
 */
export function formVersionFor(pack: PackId, fields: readonly LeadFieldKey[]): string {
  const labels = fields.map((f) => [f, PENDING_FIELD_LABELS[f]]);
  return createHash("sha256").update(JSON.stringify({ v: 1, pack, labels, consent: PENDING_CONSENT_LINE })).digest("hex");
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string);
}

function page(marker: string, title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>${escapeHtml(title)}</title></head><body><main ${marker}><h1>${escapeHtml(title)}</h1>${body}<p><a href="/">Back to the site</a></p></main></body></html>`;
}

/** PENDING (LF9): names the business and says the request was sent to it. No reply time. */
export function sentPageHtml(business: { readonly name: string }): string {
  return page(SENT_MARKER, "Request sent", `<p>Your request was sent to ${escapeHtml(business.name)}.</p>`);
}

/** PENDING (LF9): not sent, with the phone on record. */
export function notSentPageHtml(business: { readonly name: string; readonly phone: string | null }): string {
  const call = business.phone
    ? `<p>Please call ${escapeHtml(business.name)} at <a href="tel:${escapeHtml(business.phone.replace(/[^0-9+]/g, ""))}">${escapeHtml(business.phone)}</a>.</p>`
    : "<p>Please try again later.</p>";
  return page(NOT_SENT_MARKER, "Request not sent", `<p>Your request was not sent.</p>${call}`);
}
