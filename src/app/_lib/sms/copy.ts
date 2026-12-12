import { createHash } from "node:crypto";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { SMS_LINES } from "@/app/_lib/legal/tenant";

/**
 * Issue #12: every line a caller, a texter or an owner reads. Draft wording:
 * the consent prompt, the keyword answers and the text-back footer wait on
 * the compliance officer. The SMS terms themselves are on main (#155:
 * Terms section 14, Privacy "Texts and calls"), still marked "not available
 * yet" until the flip. Nothing here is sent while SMS_TEXT_BACK_LIVE is false.
 */
export const SMS_COPY_STATUS = "draft_pending_legal" as const;

/** The help address. HELP names this and no phone number. */
export const SMS_HELP_EMAIL = CONTACT_INBOX;

/**
 * The disclosure every missed-call text carries, word for word the client
 * site's text message terms (`SMS_LINES` in `@/app/_lib/legal/tenant`, the
 * #74 wording shared with docs/legal and the client /terms page). One
 * source, so the consent, the first text and the published terms cannot
 * drift apart (copy.test.ts).
 */
export const TEXT_BACK_DISCLOSURE = `${SMS_LINES.TEXT_BACK_FREQUENCY} ${SMS_LINES.RATES} ${SMS_LINES.HELP_STOP}`;

/**
 * The offer, in the words the client's /privacy and /terms pages use for it
 * ("press 1 to get one text from {business} at the number you called
 * from"), then the same disclosure. Spoken to the caller after a missed
 * call, and stored verbatim as the evidence on the caller's `call_keypress`
 * consent event: the keypress is consent to exactly these words.
 */
export function missedCallConsentText(businessName: string): string {
  return `Sorry we missed your call. Press 1 to get one text from ${businessName} at the number you called from. ${TEXT_BACK_DISCLOSURE}`;
}

/** sha256 hex of the exact consent words: the version a keypress opt in records (0076). */
export function consentPromptVersion(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** Kept for callers of the first draft: the spoken prompt is the consent text. */
export const textBackPrompt = missedCallConsentText;

export const KEYPRESS_SENDING = "Thanks. We are sending you a text now. Goodbye.";
export const KEYPRESS_NOT_SENT = "Sorry, we could not send a text right now. Please call again later. Goodbye.";
export const KEYPRESS_OPTED_OUT = "This number has opted out of texts from us. Text START to get texts again. Goodbye.";

/** The owner's approved wording, then the terms' disclosure, always (the first text to a new number carries it in full). */
export function textBackBody(template: string): string {
  const t = template.trim();
  return t.endsWith(TEXT_BACK_DISCLOSURE) ? t : `${t} ${TEXT_BACK_DISCLOSURE}`;
}

/**
 * INV-7 S9 (compliance review on PR #158): the missed-call text names the
 * business and carries no offer, price or promotion. The campaign is
 * registered for replies to a missed call, not marketing, and a promotion in
 * it would be a marketing text sent on one keypress. "Free" is refused only
 * as an offer ("free estimates"), so "feel free to reply" passes. Null when
 * the wording passes.
 */
const PROMO =
  /[$%\u00a2\u20ac\u00a3]|\bfree\s+(estimates?|quotes?|inspections?|service|consults?|consultations?|trials?|gifts?|installs?|installation|diagnostics?|delivery)\b|\b(discounts?|on sale|deals?|coupons?|promo(tion)?s?|special offers?|percent off|limited time|save \d+)\b/i;

export function templateProblem(template: string, businessName: string): "template_name" | "template_promo" | null {
  const name = businessName.trim().toLowerCase();
  if (name.length > 0 && !template.toLowerCase().includes(name)) return "template_name";
  if (PROMO.test(template)) return "template_promo";
  return null;
}

/** A starting point the owner edits and approves. Not sent until they save it. */
export function suggestedTemplate(businessName: string): string {
  return `Hi, this is ${businessName}. Sorry we missed your call. How can we help? Reply here and we will get back to you.`;
}

export function stopReply(businessName: string): string {
  return `You will get no more texts from ${businessName} at this number. Reply START to get texts again.`;
}

export function startReply(businessName: string): string {
  return `You can get texts from ${businessName} again. ${TEXT_BACK_DISCLOSURE}`;
}

export function helpReply(businessName: string): string {
  return `${businessName} texts through CustomerReady. For help, email ${SMS_HELP_EMAIL}. Reply STOP to opt out.`;
}

/** /account. */
export const SECTION_HEADING = "Texts";
export const SECTION_INTRO =
  "Customers can text your tracking number, and you can reply here. When you miss a call, the caller can press 1 to get one text from you.";
export const REGISTRATION_LABELS: Readonly<Record<string, string>> = {
  not_started: "Not started. Texting registration starts when your site is published.",
  subaccount_created: "Started. Your texting registration has not been sent for review yet.",
  brand_pending: "Your business is being reviewed by the phone carriers.",
  campaign_pending: "Your texting use is being reviewed by the phone carriers.",
  approved: "Approved. Texts can send.",
  rejected: "The carriers did not approve your registration. We will contact you.",
  closed: "Closed.",
};
export const TEMPLATE_HEADING = "Missed call text";
export const TEMPLATE_NOTE = "This is the one text a caller gets after pressing 1. We add the opt-out line if it is missing.";
export const TEMPLATE_SAVE = "Save this text";
export const TEMPLATE_OFF = "Turn off missed call texts";
export const INBOX_HEADING = "Inbox";
export const INBOX_EMPTY = "No texts yet.";
export const REPLY_LABEL = "Reply";
export const REPLY_SEND = "Send";
export const USAGE_HEADING = "This billing period";

export const OWNER_MESSAGES: Readonly<Record<string, string>> = {
  sent: "Sent.",
  template_saved: "Saved. Callers who press 1 get this text.",
  template_off: "Missed call texts are off.",
  disabled: "Texting is not available on your plan.",
  not_registered: "Texts can send once your registration is approved.",
  no_number: "Get a tracking number first.",
  suppressed: "This person opted out of texts. They can text START to opt back in.",
  no_consent: "You can reply only to people who have texted you.",
  quiet_hours: "It is between 8 PM and 8 AM for this customer. Send after 8 AM.",
  invalid: "Write a message first. Keep it under 1,600 characters.",
  template_name: "Put your business name in the text, so the caller knows who it is from.",
  template_promo: "Leave out offers, prices and discounts. This text only answers a missed call.",
  failed: "That did not send. Try again in a minute.",
};

export function usageNotice(resource: "texts" | "call_minutes", used: number, included: number): string {
  const what = resource === "texts" ? "texts" : "call minutes";
  return `You have used ${used.toLocaleString("en-US")} of your ${included.toLocaleString("en-US")} included ${what} this billing period. Over that, each is billed on your next invoice. Nothing stops working.`;
}
