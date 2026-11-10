import type { CallSource, CallStatus, CallerIdMode } from "@/lib/providers/db/call-tracking";

/**
 * Issue #11: the words of call tracking, in /account, /ops, the CSV and the
 * notice a caller hears. No em dashes and no filler (the issue's writing rule).
 *
 * The recording consent and the caller notice are legal wording (label
 * approval: legal). They stay `draft_pending_compliance` until the compliance
 * officer rules; any change to either is a new version for that office.
 */
export const RECORDING_COPY_STATUS = "draft_pending_compliance" as const;

/** Spoken to every caller before a recorded call is put through. */
export const RECORDING_NOTICE = "This call will be recorded.";

/** The statement the owner agrees to, stored verbatim as the grant's evidence. */
export function recordingConsentStatement(businessName: string): string {
  return (
    `I want calls to the ${businessName} tracking number recorded. ` +
    `Before each call is put through, the caller will hear: "${RECORDING_NOTICE}" ` +
    "I am responsible for using recordings lawfully. I can turn recording off at any time from my account."
  );
}

export const SECTION_HEADING = "Call tracking";
export const SECTION_INTRO =
  "Get a local number for your website. Calls to it ring your phone, and each call is listed here with its time, length and result.";
export const PROVISION_BUTTON = "Get my tracking number";
export const NUMBER_LABEL = "Your tracking number";
export const FORWARDS_LABEL = "Rings";
export const SITE_LINE = "Your website shows this number in place of your own. Your Google Business Profile keeps your own number.";

export const CALLER_ID_LEGEND = "When a call rings your phone, show";
export const CALLER_ID_LABELS: Readonly<Record<CallerIdMode, string>> = {
  caller: "The caller's number, so you can call them back",
  tracking: "Your tracking number, so you know the call came from your website",
};
export const CALLER_ID_SAVE = "Save";

export const RECORDING_HEADING = "Recording";
export const RECORDING_OFF_LINE = "Recording is off.";
export const RECORDING_ON_LINE = "Recording is on. Before each call is put through, the caller hears:";
export const RECORDING_AGREE_LABEL = "I agree to the statement above.";
export const RECORDING_ON_BUTTON = "Turn on recording";
export const RECORDING_OFF_BUTTON = "Turn off recording";

export const LOG_HEADING = "Calls";
export const LOG_EMPTY = "No calls in this range yet.";
export const LOG_FROM = "From";
export const LOG_TO = "To";
export const LOG_SOURCE = "Source";
export const LOG_FILTER = "Show calls";
export const LOG_CSV = "Download as CSV";
export const LOG_TRUNCATED = "Showing the newest 200. The CSV has every call in the range.";

export const SOURCE_LABELS: Readonly<Record<CallSource, string>> = { site: "Website", gbp: "Google Business Profile" };
export const STATUS_LABELS: Readonly<Record<CallStatus, string>> = {
  in_progress: "In progress",
  answered: "Answered",
  missed: "Missed",
  voicemail: "Voicemail",
};
export const WITHHELD = "Number withheld";

export const OWNER_MESSAGES: Readonly<Record<string, string>> = {
  provisioned: "Your tracking number is ready. Calls to it ring your phone.",
  exists: "You already have a tracking number.",
  no_number: "No local number is free in your area code right now. Try again tomorrow, or reply to your plan email.",
  no_phone: "Add a phone number to your business details first. Calls forward to it.",
  callerid: "Saved.",
  recording_on: "Recording is on.",
  recording_off: "Recording is off.",
  agree: "Tick the box to agree before turning on recording.",
  off: "Call tracking is not available on your plan.",
  failed: "That did not work. Try again in a minute.",
};
