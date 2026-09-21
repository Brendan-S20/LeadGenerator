/**
 * Structured logging for the transactional email adapter, closed-scalar the
 * same way `places/log.ts` is: the template name, the outcome, our own
 * timing, and the recipient's domain, never the full address and never the
 * rendered body (which for `magic_link` is a live sign-in token).
 */

import type { EmailErrorKind } from "./errors";
import type { EmailTemplateName } from "./templates";

export type EmailOutcome = "sent" | "failed";

export interface EmailLogRecord {
  readonly template: EmailTemplateName;
  /** The domain half of the recipient only, lowercased. Never the full address. */
  readonly toDomain: string;
  readonly at: string;
  readonly outcome: EmailOutcome;
  readonly errorKind?: EmailErrorKind;
}

export type EmailLogger = (record: EmailLogRecord) => void;

/** Extracts the domain from an address for the logger. Never returns the local part. */
export function domainOf(address: string): string {
  const at = address.lastIndexOf("@");
  if (at === -1 || at === address.length - 1) return "unknown";
  return address.slice(at + 1).trim().toLowerCase();
}

/** Failures only, the same default as Places and Billing: a sent email is unremarkable. */
export const defaultEmailLogger: EmailLogger = (record) => {
  if (record.outcome === "sent") return;
  // eslint-disable-next-line no-console
  console.warn(JSON.stringify(record));
};

export const silentEmailLogger: EmailLogger = () => {};
