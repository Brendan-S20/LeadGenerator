/**
 * Issue #70: every word a Command owner reads about the named contact, the
 * quarterly call and the quarterly refresh, in /account and in email. Held
 * here so growth reviews one file. Plain sentences, no em dashes.
 */

/** "Tue, Nov 4, 10:00 AM EST", in the business's own zone (ADR-0033). */
export function callTimeLabel(iso: string | Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
    timeZoneName: "short",
  }).format(new Date(iso));
}

export const CONTACT_HEADING = "Your named contact";
export const CONTACT_LINE = "Write to this address with anything about your site. It reaches the person who runs your account.";

export const CALL_HEADING = "Your quarterly call";
export const CALL_INTRO = "Once a quarter we go over your site with you and plan the updates for the next season. Pick a time that suits you.";
export const CALL_NONE_OPEN = "No times are open right now. Check back, or email your named contact.";
export const CALL_BOOK_BUTTON = "Book this time";
export const CALL_MOVE_LABEL = "Move to another time";
export const CALL_MOVE_BUTTON = "Move my call";
export const CALL_CANCEL_BUTTON = "Cancel my call";
export const callBookedLine = (when: string, minutes: number) => `Booked for ${when}, ${minutes} minutes. We call the phone number on your site.`;
export const CALL_TIMES_NOTE = "Times are shown in your business's time zone.";
/** A time must be this far off for the owner to book or move to it. */
export const CALL_LEAD_HOURS = 24;
export const CALL_LEAD_NOTE = `You can book or move a call up to ${CALL_LEAD_HOURS} hours before it starts.`;

/** /account's one-line answers after an action, by query value. */
export const CALL_MESSAGES: Readonly<Record<string, string>> = {
  booked: "Your call is booked. We sent a confirmation with a calendar file.",
  moved: "Your call is moved. We sent the new time with a calendar file.",
  canceled: "Your call is canceled. We sent a note so it comes off your calendar.",
  taken: "That time was just taken. Pick another.",
  late: `That time is less than ${CALL_LEAD_HOURS} hours away. Pick a later one.`,
  unavailable: "Call booking is part of the Command plan.",
  no_phone: "We call the phone number on your site, and your site has none yet. Email your named contact to add one.",
  failed: "Something went wrong. Nothing changed. Try again in a minute.",
};

// ------------------------------------------------------------ email

export type CallEmailKind = "booked" | "moved" | "canceled";

export interface CallEmailFacts {
  readonly businessName: string;
  readonly when: string;
  readonly minutes: number;
  /** The time before a move, for "moved". */
  readonly previous?: string;
  readonly contact: string;
  /** Who canceled, for "canceled". */
  readonly canceledBy?: "owner" | "ops";
}

export function callEmailSubject(kind: CallEmailKind, f: Pick<CallEmailFacts, "businessName" | "when">): string {
  if (kind === "booked") return `Quarterly call booked: ${f.when}`;
  if (kind === "moved") return `Quarterly call moved to ${f.when}`;
  return `Quarterly call canceled: ${f.when}`;
}

export function callEmailText(kind: CallEmailKind, f: CallEmailFacts): string {
  const lines: string[] = [];
  if (kind === "booked") {
    lines.push(`Your quarterly call for ${f.businessName} is booked for ${f.when}. It runs ${f.minutes} minutes.`);
    lines.push("We will call the phone number on your site. The calendar file attached adds the call to your calendar.");
  } else if (kind === "moved") {
    lines.push(`Your quarterly call for ${f.businessName} moved${f.previous ? ` from ${f.previous}` : ""} to ${f.when}. It runs ${f.minutes} minutes.`);
    lines.push("The calendar file attached updates the call in your calendar.");
  } else {
    lines.push(`The quarterly call for ${f.businessName} on ${f.when} is canceled${f.canceledBy === "ops" ? " by our team" : ""}.`);
    lines.push("The calendar file attached takes it off your calendar. You can book a new time in your account.");
  }
  lines.push(`Questions? Reply to this email or write to ${f.contact}.`);
  lines.push("CustomerReady, a product of The North");
  return lines.join("\n\n");
}

export const callIcsSummary = (businessName: string) => `CustomerReady quarterly call: ${businessName}`;
export const callIcsDescription = (contact: string) => `Your quarterly site review with CustomerReady. Questions: ${contact}`;

export interface RefreshEmailFacts {
  readonly businessName: string;
  readonly siteUrl: string;
  /** One change per line, as the operator wrote them. */
  readonly changes: readonly string[];
  readonly contact: string;
}

export const refreshEmailSubject = (businessName: string) => `Your seasonal site refresh is live: ${businessName}`;

export function refreshEmailText(f: RefreshEmailFacts): string {
  return [
    `We refreshed the site for ${f.businessName} for the season. Here is what changed:`,
    f.changes.map((c) => `- ${c}`).join("\n"),
    `See it here: ${f.siteUrl}`,
    `Want something different? Reply to this email or write to ${f.contact}.`,
    "CustomerReady, a product of The North",
  ].join("\n\n");
}
