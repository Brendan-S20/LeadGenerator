/**
 * Structured logging for the outbound provider, closed-scalar like
 * `places/log.ts`: template, recipient source, outcome, error kind, and the
 * recipient's domain. Never the full address, never the unsubscribe URL
 * (it carries the address and a token), never the rendered body.
 *
 * Deliberately a copy of the transactional `domainOf` rather than an import
 * of it: INV-8 separation means this tree imports nothing from `../email`.
 */

import type { OutboundErrorKind } from "./errors";
import type { OutboundTemplateName } from "./templates";
import type { RecipientSource } from "./types";

export type OutboundOutcome = "sent" | "refused_suppressed" | "refused_sample" | "failed";

export interface OutboundLogRecord {
  readonly template: OutboundTemplateName | "unknown";
  /** The domain half of the recipient only. Never the full address. */
  readonly toDomain: string;
  readonly recipientSource: RecipientSource | "invalid";
  readonly transport: string;
  readonly at: string;
  readonly outcome: OutboundOutcome;
  readonly errorKind?: OutboundErrorKind;
}

export type OutboundLogger = (record: OutboundLogRecord) => void;

/** Extracts the domain from an address for the logger. Never returns the local part. */
export function outboundDomainOf(address: string): string {
  const at = address.lastIndexOf("@");
  if (at === -1 || at === address.length - 1) return "unknown";
  return address.slice(at + 1).trim().toLowerCase();
}

/**
 * Logs refusals and failures, not sends. A refusal is worth a line: it means
 * some path tried to mail a suppressed address, which is the re-send hole
 * INV-25 names, caught.
 */
export const defaultOutboundLogger: OutboundLogger = (record) => {
  if (record.outcome === "sent") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentOutboundLogger: OutboundLogger = () => {};
