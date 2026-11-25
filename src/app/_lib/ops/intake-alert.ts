import { controlDomainOf } from "@/app/_lib/origin";
import { isOtherTrade, tradeLabel } from "@/app/_lib/intake/schema";
import type { TradeIntakeRecord } from "@/app/_lib/intake/store";
import { buildIntakeReceivedAlert, buildOtherRequestReceivedAlert, transactionalEmailFromEnv, type EmailMessage } from "@/lib/providers/email";
import { thrownKind } from "./write-audit";

/**
 * Issue #39: each stored /start submission sends one ops alert to
 * `OPS_ALERT_TO` (the support inbox, docs/12-go-live.md 3e), so a request
 * never waits unseen. Brendan approved what it carries: the business name,
 * the trade, the city and state, and the link to /ops/intake on the control
 * host. Never the phone number, the email, the owner's name or the license
 * number; the provider refuses any of them (`validate.ts`).
 *
 * An Other business request (issue #240) gets its own alert INSTEAD, never
 * both, in the words Brendan approved 2026-11-24, linking to /ops/requests
 * where Accept and Decline are. It never carries the owner's own description,
 * which is free text and could hold a phone or an email.
 *
 * It runs after the row is stored and it never throws. A missing inbox, no
 * sender, or a failed send logs one line with the class only (no business
 * name, ADR-0024 decision 2) and the submission stands. The ops intake list
 * shows every request whether or not this sent.
 */

export type IntakeAlertOutcome =
  | { readonly status: "sent" }
  | { readonly status: "no_recipient" }
  | { readonly status: "no_sender" }
  | { readonly status: "send_failed"; readonly error: string };

export interface IntakeAlertDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly now: () => Date;
  /** The transactional sender, or null when none can deliver. */
  readonly sender: (env: Readonly<Record<string, string | undefined>>) => { send(message: EmailMessage): Promise<void> } | null;
  readonly log: (line: string) => void;
}

export function defaultIntakeAlertDeps(): IntakeAlertDeps {
  return {
    env: process.env,
    now: () => new Date(),
    sender: (env) => transactionalEmailFromEnv(env),
    log: (line) => console.error(line),
  };
}

/** The ops intake list on the control host. Built from `CONTROL_DOMAIN`, never from a request. */
export function intakeListLink(env: Readonly<Record<string, string | undefined>>): string {
  return `https://${controlDomainOf(env)}/ops/intake`;
}

/** The requests inbox on the control host, where an Other request is accepted or declined. Same rule as above. */
export function requestsInboxLink(env: Readonly<Record<string, string | undefined>>): string {
  return `https://${controlDomainOf(env)}/ops/requests`;
}

/**
 * One plain line: control characters become spaces, an `@` cannot make a name
 * read as an address, and `://` is dropped so a name cannot carry a link
 * (docs/03, amendment 2026-10-17).
 */
function plain(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/@/g, " at ")
    .replace(/:\/\//g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function intakeReceivedMessage(record: TradeIntakeRecord, deps: IntakeAlertDeps): EmailMessage | null {
  return buildIntakeReceivedAlert(
    {
      kind: "intake_received",
      businessName: plain(record.businessName),
      trade: plain(tradeLabel(record.trade)),
      city: plain(record.city),
      state: record.state ?? null,
      link: intakeListLink(deps.env),
      receivedAt: deps.now(),
    },
    deps.env,
  );
}

function otherRequestMessage(record: TradeIntakeRecord, deps: IntakeAlertDeps): EmailMessage | null {
  const submitted = new Date(record.submittedAt);
  return buildOtherRequestReceivedAlert(
    {
      kind: "other_request_received",
      businessName: plain(record.businessName),
      city: plain(record.city),
      state: record.state ?? null,
      link: requestsInboxLink(deps.env),
      // The stored request's own time; the send clock only if it does not read as one.
      receivedAt: Number.isNaN(submitted.getTime()) ? deps.now() : submitted,
    },
    deps.env,
  );
}

export async function alertIntakeReceived(record: TradeIntakeRecord, deps: IntakeAlertDeps): Promise<IntakeAlertOutcome> {
  try {
    const message = isOtherTrade(record.trade) ? otherRequestMessage(record, deps) : intakeReceivedMessage(record, deps);
    if (message === null) {
      deps.log("[intake] new request alert not sent: OPS_ALERT_TO is not set");
      return { status: "no_recipient" };
    }
    const sender = deps.sender(deps.env);
    if (sender === null) {
      deps.log("[intake] new request alert not sent: no transactional sender");
      return { status: "no_sender" };
    }
    await sender.send(message);
    return { status: "sent" };
  } catch (err) {
    const error = thrownKind(err);
    deps.log(`[intake] new request alert send failed: ${error}`);
    return { status: "send_failed", error };
  }
}
