import { createHash } from "node:crypto";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";

/**
 * Issue #68: the words of owner alerts and the missed-call reply. No em
 * dashes and no filler (the issue's writing rule).
 *
 * The opt-in words, the confirmation, the alert, the HELP reply, the spoken
 * prompt and the instant reply are legal and carrier wording (label approval:
 * legal; the opt-in text's source is section B5 of the outside-waits guide,
 * which is not in the repo). They stay `draft_pending_compliance` until the
 * compliance officer rules. Any change to the opt-in words or the prompt is a
 * new version: the hash below changes, and consent records keep the version
 * each person agreed to.
 */
export const GROWTH_SMS_COPY_STATUS = "draft_pending_compliance" as const;

/** SHA-256 hex of a text, the version stored beside a consent. */
export function versionOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The opt-in words beside the unchecked box. Stored verbatim as the grant's evidence. */
export function ownerOptInStatement(businessName: string): string {
  return (
    `Text me at the number above when ${businessName} gets a new request, such as a missed call. ` +
    "Up to 20 alerts a day from CustomerReady. Msg & data rates may apply. " +
    "Reply STOP to stop, HELP for help. Agreeing is not required to buy."
  );
}

/** Sent once on opt in, on CustomerReady's campaign. */
export function ownerConfirmationText(businessName: string): string {
  return (
    `CustomerReady: You will get a text for each new request for ${businessName}, up to 20 a day. ` +
    "Msg & data rates may apply. Reply STOP to stop, HELP for help."
  );
}

export function missedCallAlertText(args: { businessName: string; caller: string; time: string }): string {
  return `CustomerReady: Missed call for ${args.businessName} from ${args.caller} at ${args.time}. Reply STOP to stop alerts.`;
}

export function inboundTextAlertText(args: { businessName: string; caller: string; time: string }): string {
  return `CustomerReady: New text for ${args.businessName} from ${args.caller} at ${args.time}. Reply STOP to stop alerts.`;
}

export function formAlertText(args: { businessName: string; time: string }): string {
  return `CustomerReady: New quote request for ${args.businessName} at ${args.time}. Details are in your email. Reply STOP to stop alerts.`;
}

/**
 * The HELP reply to the owner. Decided Oct 24, 2026 at 12:06 PM ET: the
 * support email only, no phone number.
 */
export const OWNER_HELP_REPLY = `CustomerReady alerts: for help, email ${CONTACT_INBOX}. Msg & data rates may apply. Reply STOP to stop.`;
export const OWNER_STOP_REPLY = "CustomerReady: You will get no more alerts. Reply START or turn them on in your account to get them again.";
export const OWNER_START_REPLY = "CustomerReady: Alerts are back on. Msg & data rates may apply. Reply STOP to stop, HELP for help.";

/** Recorded as the evidence of a START grant. */
export const START_EVIDENCE = "START received by text from the registered mobile number.";

/**
 * Spoken to a caller whose call was not answered. The business name is
 * filled in at call time; the version is the template's, so every tenant
 * hearing the same words shares one version.
 */
export const MISSED_CALL_PROMPT_TEMPLATE =
  "Sorry we missed your call. Press 1 to get one text from {business} at this number. Message and data rates may apply. Reply STOP to opt out.";
export const MISSED_CALL_PROMPT_VERSION = versionOf(MISSED_CALL_PROMPT_TEMPLATE);
export function missedCallPrompt(businessName: string): string {
  return MISSED_CALL_PROMPT_TEMPLATE.replace("{business}", businessName);
}
/**
 * The owner's consent to the reply going out in the business's name. Stored
 * verbatim as the `sms_instant_reply` grant's evidence; it quotes the reply.
 */
export function instantReplyStatement(businessName: string, trackingPhone: string): string {
  return (
    `Text my callers back. When a call to my tracking number is not answered, the caller can press 1 to get one text from ${businessName}: ` +
    `"${instantReplyText({ businessName, businessPhone: trackingPhone })}" ` +
    "No other texts go to the caller unless they reply. I can turn this off at any time from my account."
  );
}

export const KEYPRESS_THANKS = "Thanks. We will text you shortly. Goodbye.";

/** The one instant reply, word for word from issue #68. */
export function instantReplyText(args: { businessName: string; businessPhone: string }): string {
  return (
    `${args.businessName}: Sorry we missed your call. Reply here with what you need, or call us at ${args.businessPhone}. ` +
    "Msg & data rates may apply. Reply STOP to opt out, HELP for help."
  );
}

// /account

export const ALERTS_HEADING = "Text alerts for new requests";
export const ALERTS_SUBHEADING = "Alerts on your phone";
export const ALERTS_INTRO = "Get a text on your mobile phone when a customer calls and nobody picks up.";
export const REPLY_HEADING = "Text missed callers back";
export const REPLY_OFF_LINE = "Off. Missed callers hear no offer of a text.";
export const REPLY_ON_LINE = "On. A missed caller can press 1 to get this one text from your tracking number:";
export const REPLY_AGREE_LABEL = "I agree to the above.";
export const REPLY_ON_BUTTON = "Turn on missed-call texts";
export const REPLY_OFF_BUTTON = "Turn off missed-call texts";
export const REPLY_NEEDS_NUMBER = "This needs your tracking number first.";
export const MOBILE_LABEL = "Your mobile number";
export const OPT_IN_BUTTON = "Turn on text alerts";
export const OPT_OUT_BUTTON = "Turn off text alerts";
export const ON_LINE = "Alerts go to";
export const STOPPED_BY_TEXT = "You replied STOP, so alerts are off. Turn them on here or reply START.";
export const PENDING_LINE = "Alerts start once our texting registration is approved. Your choice is saved.";
export const GROWTH_NUMBER_INTRO = "Your plan includes a local tracking number for your website. Calls to it ring your phone.";
export const GROWTH_NUMBER_BUTTON = "Get my tracking number";
export const GROWTH_NUMBER_LABEL = "Your tracking number";
export const GROWTH_NUMBER_RINGS = "Rings";

export const ALERT_MESSAGES: Readonly<Record<string, string>> = {
  on: "Text alerts are on.",
  off: "Text alerts are off.",
  agree: "Tick the box to agree before turning this on.",
  reply_on: "Missed-call texts are on.",
  reply_off: "Missed-call texts are off.",
  mobile: "Enter a US mobile number, area code first.",
  provisioned: "Your tracking number is ready.",
  exists: "You already have a tracking number.",
  no_number: "No local number was free in your area code. Try again tomorrow.",
  no_phone: "Add your business phone first, so calls have somewhere to ring.",
  failed: "That didn't go through. Try again in a minute.",
};
