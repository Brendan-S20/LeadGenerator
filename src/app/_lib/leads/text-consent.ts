import { loadSubscription } from "@/app/_lib/billing/store";
import { consentConfirmText, SMS_CONSENT_CONFIRM } from "@/app/_lib/sms/consent-confirm";
import { smsAllows } from "@/app/_lib/sms/gate";
import { recipientInQuietHours } from "@/app/_lib/sms/recipient-zone";
import { sendingLine, sendText, type SmsDeps, type SmsTenant } from "@/app/_lib/sms/send";
import { loadSmsTenant, smsDeps } from "@/app/_lib/sms/wiring";
import { DbError } from "@/lib/providers/db/errors";
import { consentPromptVersion } from "@/lib/providers/db/sms";
import { toE164 } from "@/lib/providers/telephony";

/**
 * Issue #68: the separate box on a tenant's quote form that says "you may text
 * me". Never checked in advance, never required. Anyone can type any number
 * into a form, so a tick is only pending: the number gets one confirmation
 * request (`sms/consent-confirm.ts`) and nothing else until it answers YES.
 *
 * Off. It shows, and anything is recorded, only with SMS_FORM_CONSENT_LIVE on,
 * both the box's and the confirmation's switches on, texting itself on, and a
 * Growth or Command plan. Brendan approved the exact words below on Dec 15,
 * 2026, and a test holds them; that approval turns nothing on. Storing a
 * pending consent needs migrations 0081 and 0083.
 */
export const SMS_FORM_CONSENT_LIVE = false as boolean;
export const SMS_FORM_CONSENT_WORDING_APPROVED = false as boolean;
export const SMS_FORM_CONSENT_WORDS =
  "Text me about this request. I agree that {business} may send text messages to the number above about my request. We will first text you to confirm: reply YES. Message frequency varies. Message and data rates may apply. Reply STOP to opt out, HELP for help. Agreeing is not required to send this request.";

export const LEAD_TEXT_CONSENT_FIELD = "text_consent";
export const LEAD_TEXT_CONSENT_VALUE = "yes";

export interface TextConsentDeps {
  readonly formLive: boolean;
  readonly wordingApproved: boolean;
  /** Whether texting is on for this tenant's plan. Read only once both flags above are on. */
  readonly allows: (slug: string) => Promise<boolean>;
  /** What the confirmation request leaves by. */
  readonly sms: () => SmsDeps;
  readonly tenant: (slug: string) => Promise<SmsTenant | null>;
}

export function defaultTextConsentDeps(): TextConsentDeps {
  return {
    formLive: SMS_FORM_CONSENT_LIVE,
    wordingApproved: SMS_FORM_CONSENT_WORDING_APPROVED && SMS_CONSENT_CONFIRM.approved,
    allows: async (slug) => smsAllows(await loadSubscription(slug)),
    sms: smsDeps,
    tenant: loadSmsTenant,
  };
}

/** The box's words for this business, or null when there is no box. A read that fails means no box. */
export async function textConsentWords(slug: string, business: string, deps: TextConsentDeps): Promise<string | null> {
  if (!deps.formLive || !deps.wordingApproved) return null;
  try {
    if (!(await deps.allows(slug))) return null;
  } catch {
    return null;
  }
  return SMS_FORM_CONSENT_WORDS.replace(/\{business\}/g, () => business);
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Puts the box above the send button of a live form. */
export function withTextConsentBox(html: string, words: string): string {
  const box = `<label class="nl-consent"><input type="checkbox" name="${LEAD_TEXT_CONSENT_FIELD}" value="${LEAD_TEXT_CONSENT_VALUE}"> ${escape(words)}</label>`;
  return html.split('<button type="submit" class="nl-send">').join(`${box}<button type="submit" class="nl-send">`);
}

export type FormConsentOutcome = "asked" | "not_sent" | "no_number" | "opted_out" | "already_known" | "not_sendable" | "quiet_hours";

/**
 * Records a ticked box as pending and asks that number to confirm, once ever
 * per business and number. A number that opted out, already consented, has
 * texted the business, or was already asked gets nothing. Nothing is recorded
 * when the request could not go now (no words, no line, quiet hours), so a
 * later request from the same person can still be asked.
 */
export async function recordFormTextConsent(slug: string, args: { readonly phone: string; readonly words: string; readonly at: Date }, deps: TextConsentDeps): Promise<FormConsentOutcome> {
  const phone = toE164(args.phone);
  if (phone === null) return "no_number";
  const send: SmsDeps = { ...deps.sms(), now: () => args.at };
  const tenant = await deps.tenant(slug);
  if (!tenant) return "not_sendable";
  const body = consentConfirmText(tenant.businessName, send.confirm ?? SMS_CONSENT_CONFIRM);
  if (body === null || !(await sendingLine(tenant, send)).ok) return "not_sendable";
  const prior = await send.sms.latestConsent(slug, phone);
  if (prior?.event === "opt_out") return "opted_out";
  if (prior || (await send.sms.messages(slug)).some((m) => m.counterpart === phone && m.direction === "inbound")) return "already_known";
  if (recipientInQuietHours(args.at, phone, tenant.timeZone)) return "quiet_hours";
  try {
    // One pending row per business and number (0083), so two submissions at once ask once.
    await send.sms.appendConsent(slug, { phone, event: "opt_in_pending", source: "quote_form", evidence: args.words, promptVersion: consentPromptVersion(args.words), at: args.at });
  } catch (error) {
    if (error instanceof DbError && error.kind === "conflict") return "already_known";
    throw error;
  }
  return (await sendText(tenant, { to: phone, body, kind: "consent_request" }, send)).ok ? "asked" : "not_sent";
}
