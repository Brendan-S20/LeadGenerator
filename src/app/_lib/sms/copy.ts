import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/**
 * Issue #12: every line a caller, a texter or an owner reads. Draft wording:
 * the consent prompt, the keyword answers and the text-back footer wait on
 * the compliance officer and on #74 (Privacy and Terms SMS terms), which is
 * not done. Nothing here is sent while SMS_TEXT_BACK_LIVE is false.
 */
export const SMS_COPY_STATUS = "draft_pending_legal" as const;

/** The help address. HELP names this and no phone number. */
export const SMS_HELP_EMAIL = CONTACT_INBOX;

const KEYWORD_FOOTER = "Reply STOP to opt out, HELP for help.";

/** Spoken after a missed call. The keypress is the caller's consent to one text. */
export function textBackPrompt(businessName: string): string {
  return `Sorry we missed your call. To get one text from ${businessName} at this number, press 1. Message and data rates may apply. Reply STOP to opt out.`;
}

export const KEYPRESS_SENDING = "Thanks. We are sending you a text now. Goodbye.";
export const KEYPRESS_NOT_SENT = "Sorry, we could not send a text right now. Please call again later. Goodbye.";
export const KEYPRESS_OPTED_OUT = "This number has opted out of texts from us. Text START to get texts again. Goodbye.";

/** The owner's approved wording, with the opt-out line added when the owner left it out. */
export function textBackBody(template: string): string {
  const t = template.trim();
  return /\bSTOP\b/.test(t) ? t : `${t} ${KEYWORD_FOOTER}`;
}

/** A starting point the owner edits and approves. Not sent until they save it. */
export function suggestedTemplate(businessName: string): string {
  return `Hi, this is ${businessName}. Sorry we missed your call. How can we help? Reply here and we will get back to you.`;
}

export function stopReply(businessName: string): string {
  return `You will get no more texts from ${businessName} at this number. Reply START to get texts again.`;
}

export function startReply(businessName: string): string {
  return `You can get texts from ${businessName} again. ${KEYWORD_FOOTER}`;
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
  quiet_hours: "It is between 9 PM and 8 AM for this customer. Send after 8 AM.",
  invalid: "Write a message first. Keep it under 1,600 characters.",
  failed: "That did not send. Try again in a minute.",
};

export function usageNotice(resource: "texts" | "call_minutes", used: number, included: number): string {
  const what = resource === "texts" ? "texts" : "call minutes";
  return `You have used ${used.toLocaleString("en-US")} of your ${included.toLocaleString("en-US")} included ${what} this billing period. Over that, each is billed on your next invoice. Nothing stops working.`;
}
