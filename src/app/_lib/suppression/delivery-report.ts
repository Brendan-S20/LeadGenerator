import type { IntakeEvent } from "./intake";

/**
 * Reads a bounce or a spam complaint mailed back to us as a standard report,
 * and turns it into the `IntakeEvent`s that `recordDeliveryFailures` takes
 * (issue #65, INV-25). It is pure: no network, no mailbox, no store. The intake
 * route calls it for a raw report. Where the reports land (a mailbox, a forwarder) and who feeds
 * them in is a separate decision; this only fixes what a report means.
 *
 * Two formats, both standard and provider-independent:
 *   - RFC 3464 delivery status (`multipart/report; report-type=delivery-status`).
 *     A recipient counts as a hard bounce only when its Action is `failed` and
 *     its Status is 5.1.x (the address or its domain does not exist). A full
 *     mailbox (5.2.x), a message too large (5.3.4), a policy refusal (5.7.x)
 *     and every 4.x.x are not recorded: the suppression list is append only,
 *     so a wrong entry cannot be taken back.
 *   - RFC 5965 abuse report (`report-type=feedback-report`). Only
 *     `Feedback-Type: abuse` is a complaint. `not-spam`, `opt-out` and the
 *     rest are not.
 *
 * FORGED REPORTS. Anyone can mail a fake report naming any address, and the
 * list is permanent. So a report counts only when it quotes the Message-ID of
 * a message we sent, and only for the address that message went to:
 * `sentTo` is required, and a report that quotes no message of ours yields no
 * events, and one naming another address yields none for that address.
 */

export interface DeliveryReportDeps {
  /** The address this Message-ID (without angle brackets) was sent to, or null when it is not one of our sends. */
  readonly sentTo: (messageId: string) => string | null | Promise<string | null>;
  readonly now?: () => Date;
}

export type DeliveryReportResult =
  | { readonly kind: "events"; readonly events: IntakeEvent[] }
  | { readonly kind: "ignored"; readonly why: "not_a_report" | "unverified" | "nothing_recordable" | "too_large" };

export const REPORT_MAX_BYTES = 256 * 1024;
const MAX_RECIPIENTS = 20;
/** A report quotes one original. Each id is a database read, so a report stuffed with them gets this many and no more. */
export const MAX_ID_LOOKUPS = 5;

interface Part {
  readonly headers: Map<string, string>;
  readonly body: string;
}

function parseHeaders(block: string): Map<string, string> {
  const headers = new Map<string, string>();
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  for (const line of unfolded.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i <= 0) continue;
    const name = line.slice(0, i).trim().toLowerCase();
    if (!headers.has(name)) headers.set(name, line.slice(i + 1).trim());
  }
  return headers;
}

function splitEntity(raw: string): Part {
  const m = /\r?\n\r?\n/.exec(raw);
  if (!m) return { headers: parseHeaders(raw), body: "" };
  return { headers: parseHeaders(raw.slice(0, m.index)), body: raw.slice(m.index + m[0].length) };
}

function boundaryOf(contentType: string): string | null {
  const m = /boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i.exec(contentType);
  return m ? (m[1] ?? m[2] ?? null) : null;
}

function splitMultipart(body: string, boundary: string): string[] {
  const parts: string[] = [];
  const marker = `--${boundary}`;
  let current: string[] | null = null;
  for (const line of body.split(/\r?\n/)) {
    if (line === marker || line === `${marker}--`) {
      if (current) parts.push(current.join("\n"));
      current = line === marker ? [] : null;
      if (line.endsWith("--") && line !== marker) break;
    } else if (current) current.push(line);
  }
  return parts;
}

/** `rfc822; user@host` or `user@host` to the bare address, lowercased. Null when it is not one address. */
function addressOf(field: string | undefined): string | null {
  if (!field) return null;
  const value = field.replace(/^[a-z0-9-]+\s*;\s*/i, "").trim();
  const angle = /<([^<>\s]+)>/.exec(value);
  const candidate = (angle ? angle[1]! : value).trim().toLowerCase();
  return /^[^\s@<>,;]+@[^\s@<>,;]+$/.test(candidate) ? candidate : null;
}

function messageIdOf(headers: Map<string, string>): string | null {
  const v = headers.get("message-id");
  if (!v) return null;
  const m = /<([^<>\s]+)>/.exec(v);
  return m ? m[1]! : null;
}

/** Every Message-ID in the quoted original, whether it came as `message/rfc822` or as bare headers. */
function quotedMessageIds(parts: readonly Part[]): string[] {
  const ids: string[] = [];
  for (const p of parts) {
    const type = (p.headers.get("content-type") ?? "").toLowerCase();
    if (!type.startsWith("message/rfc822") && !type.startsWith("text/rfc822-headers") && !type.startsWith("message/global")) continue;
    const inner = type.startsWith("message/rfc822") || type.startsWith("message/global") ? splitEntity(p.body).headers : parseHeaders(p.body);
    const id = messageIdOf(inner);
    if (id) ids.push(id);
  }
  return ids;
}

function hardBounceRecipients(report: string): string[] {
  const out: string[] = [];
  const blocks = report.split(/\r?\n\r?\n/).slice(1); // the first block describes the message, not a recipient
  for (const block of blocks) {
    const h = parseHeaders(block);
    const action = (h.get("action") ?? "").toLowerCase();
    const status = (h.get("status") ?? "").trim();
    const who = addressOf(h.get("final-recipient")) ?? addressOf(h.get("original-recipient"));
    if (action === "failed" && /^5\.1\.\d{1,3}$/.test(status) && who) out.push(who);
  }
  return out;
}

function complaintRecipient(report: string, original: readonly Part[]): string | null {
  const h = parseHeaders(report.split(/\r?\n\r?\n/)[0] ?? "");
  if ((h.get("feedback-type") ?? "").toLowerCase() !== "abuse") return null;
  const direct = addressOf(h.get("original-rcpt-to"));
  if (direct) return direct;
  for (const p of original) {
    const type = (p.headers.get("content-type") ?? "").toLowerCase();
    if (!type.startsWith("message/rfc822")) continue;
    const to = addressOf(splitEntity(p.body).headers.get("to"));
    if (to) return to;
  }
  return null;
}

export async function readDeliveryReport(raw: string, deps: DeliveryReportDeps): Promise<DeliveryReportResult> {
  if (raw.length > REPORT_MAX_BYTES) return { kind: "ignored", why: "too_large" };
  const top = splitEntity(raw);
  const contentType = top.headers.get("content-type") ?? "";
  const boundary = boundaryOf(contentType);
  const reportType = /report-type\s*=\s*"?([a-z-]+)"?/i.exec(contentType)?.[1]?.toLowerCase();
  if (!/^multipart\/report/i.test(contentType) || !boundary || (reportType !== "delivery-status" && reportType !== "feedback-report")) {
    return { kind: "ignored", why: "not_a_report" };
  }
  const parts = splitMultipart(top.body, boundary).map(splitEntity);

  const ids = [...new Set(quotedMessageIds(parts))].slice(0, MAX_ID_LOOKUPS);
  let sentTo: string | null = null;
  for (const id of ids) {
    const to = await deps.sentTo(id);
    if (to) {
      sentTo = to.trim().toLowerCase();
      break;
    }
  }
  if (!sentTo) return { kind: "ignored", why: "unverified" };

  const occurredAt = (deps.now ?? (() => new Date()))().toISOString();
  const emails = new Set<string>();
  let kind: IntakeEvent["kind"];
  if (reportType === "delivery-status") {
    kind = "hard_bounce";
    for (const p of parts) {
      if (!(p.headers.get("content-type") ?? "").toLowerCase().startsWith("message/delivery-status")) continue;
      for (const who of hardBounceRecipients(p.body)) emails.add(who);
    }
  } else {
    kind = "complaint";
    for (const p of parts) {
      if (!(p.headers.get("content-type") ?? "").toLowerCase().startsWith("message/feedback-report")) continue;
      const who = complaintRecipient(p.body, parts);
      if (who) emails.add(who);
    }
  }
  const events = [...emails].filter((e) => e === sentTo).slice(0, MAX_RECIPIENTS).map((email): IntakeEvent => ({ kind, email, occurredAt, provider: reportType === "feedback-report" ? "arf" : "dsn" }));
  return events.length === 0 ? { kind: "ignored", why: "nothing_recordable" } : { kind: "events", events };
}
