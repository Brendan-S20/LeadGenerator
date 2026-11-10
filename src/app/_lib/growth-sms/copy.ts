import { createHash } from "node:crypto";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { SMS_LINES } from "@/app/_lib/legal/tenant";

/**
 * Issue #68: the words of owner text alerts. No em dashes and no filler (the
 * issue's writing rule).
 *
 * The opt-in, the confirmation, the alerts and the keyword replies are carrier
 * and legal wording (label approval: legal). The opt-in is built from the
 * lines the repository already pins for this program: `SMS_LINES` in
 * `src/app/_lib/legal/tenant.ts`, whose comment says the alert cap "must
 * match the opt-in checkbox (#68)", and the "Alerts to you" paragraph of
 * docs/legal/terms.md, which carries the same lines (copy.test.ts finds each
 * one there). They stay `draft_pending_compliance` until the compliance
 * officer rules. Any change to the opt-in is a new version: the hash changes,
 * and each consent keeps the version the owner agreed to.
 *
 * The missed-call "press 1" text is #158's (product decision on PR #157):
 * its prompt, consent record and send path live there, not here.
 */
export const GROWTH_SMS_COPY_STATUS = "draft_pending_compliance" as const;

/** SHA-256 hex of a text, the version stored beside a consent. */
export function versionOf(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** The product's own Terms and Privacy policy, linked beside the opt-in box. */
export const TERMS_URL = "https://customerready.app/terms";
export const PRIVACY_URL = "https://customerready.app/privacy";

/** The Terms' own sentence for what the alerts are about ("Alerts to you", docs/legal/terms.md). */
export const ALERTS_ABOUT = "CustomerReady texts you about missed calls, new texts and new requests for your business.";
/** The Terms' own sentence that texts are not a condition of buying. */
export const NOT_REQUIRED = "You do not have to turn on texts to buy any plan.";

/** The words beside the unchecked box, in this order. Every line but the first is the Terms' or `SMS_LINES`' own. */
export function ownerOptInStatement(businessName: string): string {
  return [
    `Text alerts for ${businessName} to the mobile number above.`,
    ALERTS_ABOUT,
    SMS_LINES.ALERTS_FREQUENCY,
    SMS_LINES.RATES,
    SMS_LINES.HELP_STOP,
    NOT_REQUIRED,
  ].join(" ");
}

/** The line with the two links, shown right after the statement and stored with it. */
export const OPT_IN_LINKS_LINE = `Terms: ${TERMS_URL} Privacy policy: ${PRIVACY_URL}`;

/** What the grant records: the statement and the links the owner was shown beside it. */
export function ownerOptInEvidence(businessName: string): string {
  return `${ownerOptInStatement(businessName)} ${OPT_IN_LINKS_LINE}`;
}

/** Sent once on opt in, on CustomerReady's campaign. */
export function ownerConfirmationText(businessName: string): string {
  return `CustomerReady: Text alerts are on for ${businessName}. ${SMS_LINES.ALERTS_FREQUENCY} ${SMS_LINES.RATES} ${SMS_LINES.HELP_STOP}`;
}

export function missedCallAlertText(args: { businessName: string; caller: string; time: string }): string {
  return `CustomerReady: Missed call for ${args.businessName} from ${args.caller} at ${args.time}. ${SMS_LINES.HELP_STOP}`;
}

export function inboundTextAlertText(args: { businessName: string; caller: string; time: string }): string {
  return `CustomerReady: New text for ${args.businessName} from ${args.caller} at ${args.time}. ${SMS_LINES.HELP_STOP}`;
}

export function formAlertText(args: { businessName: string; time: string }): string {
  return `CustomerReady: New quote request for ${args.businessName} at ${args.time}. Details are in your email. ${SMS_LINES.HELP_STOP}`;
}

/**
 * The HELP reply to the owner. Decided Oct 24, 2026 at 12:06 PM ET: the
 * support email only, no phone number.
 */
export const OWNER_HELP_REPLY = `CustomerReady alerts: for help, email ${CONTACT_INBOX}. ${SMS_LINES.RATES} Reply STOP to opt out.`;
export const OWNER_STOP_REPLY = "CustomerReady: You will get no more alerts. Reply START or turn them on in your account to get them again.";
export const OWNER_START_REPLY = `CustomerReady: Alerts are back on. ${SMS_LINES.RATES} ${SMS_LINES.HELP_STOP}`;

/** Recorded as the evidence of a START grant. */
export const START_EVIDENCE = "START received by text from the registered mobile number.";

// /account

export const ALERTS_HEADING = "Text alerts for new requests";
export const ALERTS_SUBHEADING = "Alerts on your phone";
export const ALERTS_INTRO = "Get a text on your mobile phone when a customer calls and nobody picks up.";
export const TERMS_LINK_LABEL = "Terms";
export const PRIVACY_LINK_LABEL = "Privacy policy";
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
  agree: "Tick the box to agree before turning alerts on.",
  mobile: "Enter a US mobile number, area code first.",
  provisioned: "Your tracking number is ready.",
  exists: "You already have a tracking number.",
  no_number: "No local number was free in your area code. Try again tomorrow.",
  no_phone: "Add your business phone first, so calls have somewhere to ring.",
  failed: "That didn't go through. Try again in a minute.",
};
