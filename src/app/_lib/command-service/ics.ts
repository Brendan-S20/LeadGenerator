/**
 * Issue #70: the calendar file on a quarterly call email (RFC 5545). Times are
 * written in UTC, so every calendar shows them in its own zone; the email text
 * names the owner's zone. One UID per tenant and quarter, so a moved call
 * replaces the old one in the owner's calendar (a higher SEQUENCE), and a
 * cancel takes it off.
 */

export interface CallIcsInput {
  readonly uid: string;
  readonly method: "REQUEST" | "CANCEL";
  /** Increases with every change to the same call: the change's time in seconds. */
  readonly sequence: number;
  readonly startsAt: Date;
  readonly minutes: number;
  readonly summary: string;
  readonly description: string;
  readonly organizer: string;
  readonly attendees: readonly string[];
  readonly stamp: Date;
}

const stampOf = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

/** RFC 5545 text escaping. */
function text(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
}

/** Folds a content line at 75 octets, as the RFC asks. */
function fold(line: string): string {
  const bytes = Buffer.from(line, "utf8");
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let start = 0;
  let limit = 75;
  while (start < bytes.length) {
    let end = Math.min(start + limit, bytes.length);
    // Never split a UTF-8 sequence.
    while (end < bytes.length && (bytes[end]! & 0xc0) === 0x80) end -= 1;
    parts.push(bytes.subarray(start, end).toString("utf8"));
    start = end;
    limit = 74;
  }
  return parts.join("\r\n ");
}

/** "quarterly-call-alpha-roofing-2026q4@customerready.app", from the call's quarter in UTC. */
export function callUid(slug: string, startsAt: Date): string {
  const quarter = Math.floor(startsAt.getUTCMonth() / 3) + 1;
  return `quarterly-call-${slug}-${startsAt.getUTCFullYear()}q${quarter}@customerready.app`;
}

export function buildCallIcs(input: CallIcsInput): string {
  const end = new Date(input.startsAt.getTime() + input.minutes * 60_000);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//The North//CustomerReady//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${input.method}`,
    "BEGIN:VEVENT",
    `UID:${input.uid}`,
    `SEQUENCE:${input.sequence}`,
    `DTSTAMP:${stampOf(input.stamp)}`,
    `DTSTART:${stampOf(input.startsAt)}`,
    `DTEND:${stampOf(end)}`,
    `SUMMARY:${text(input.summary)}`,
    `DESCRIPTION:${text(input.description)}`,
    `ORGANIZER;CN=CustomerReady:mailto:${input.organizer}`,
    ...input.attendees.map((a) => `ATTENDEE;ROLE=REQ-PARTICIPANT;RSVP=FALSE:mailto:${a}`),
    `STATUS:${input.method === "CANCEL" ? "CANCELLED" : "CONFIRMED"}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return `${lines.map(fold).join("\r\n")}\r\n`;
}
