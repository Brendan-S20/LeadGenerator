/**
 * The dev outbox. Every message the fake email provider sends is written
 * here as a JSON file instead of anywhere real, so local development and
 * `npm test` need no SMTP client and no API key. `data/outbox/` is gitignored
 * the same way `data/prospects/` is; see `data/outbox/README.md`.
 *
 * In test mode a magic link is read back from here rather than from an
 * inbox, so the file's shape is part of the contract, not an implementation
 * detail: `to`, `replyTo` (null unless the template carries one), `template`,
 * `data` (with every `Date` as an ISO string,
 * `JSON.stringify`'s own behavior for a `Date`), `sentAt`, and a `marker`
 * that is always the literal string `"TEST"`, unmissable in a raw file
 * listing.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { renderMailHtml } from "./smtp";
import type { EmailMessage, LeadReceivedEmailData } from "./templates";
import type { ShopOrderPaidEmailData } from "./shop-order";

export const DEFAULT_OUTBOX_DIR = join(process.cwd(), "data", "outbox");

export interface OutboxOptions {
  dir?: string;
  now?: () => Date;
  /** Injected so a test can assert on a predictable filename. */
  idFactory?: () => string;
}

export interface OutboxRecord {
  readonly to: string;
  /**
   * The Reply-To the message carried: the watched inbox on the two photo
   * emails (U2, required there by the type), null on every other template.
   * A test asserting U2 reads it from here.
   */
  readonly replyTo: string | null;
  readonly template: EmailMessage["template"];
  readonly data: EmailMessage["data"];
  readonly sentAt: string;
  readonly marker: "TEST";
  /**
   * Issue #126: the branded HTML part the live sender would attach, so a dev
   * can open it. Absent on lead_received, whose body is withheld from disk.
   */
  readonly html?: string;
}

function defaultId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** What the outbox keeps of a lead_received email: identifiers and the fixed subject, never the request. */
function leadReceivedOutboxData(data: LeadReceivedEmailData): EmailMessage["data"] {
  return {
    tenantSlug: data.tenantSlug,
    receivedAt: data.receivedAt,
    accountUrl: data.accountUrl,
    subject: data.subject,
    withheld: "the request is not written to disk",
  } as unknown as EmailMessage["data"];
}

/** What the outbox keeps of a shop_order_paid email (ruling 2026-11-12, S9): the order's reference and totals, never the buyer. */
function shopOrderOutboxData(data: ShopOrderPaidEmailData): EmailMessage["data"] {
  return {
    tenantSlug: data.tenantSlug,
    orderReference: data.orderReference,
    fulfillment: data.fulfillment,
    totalCents: data.totalCents,
    paidAt: data.paidAt,
    orderUrl: data.orderUrl,
    subject: data.subject,
    withheld: "the buyer's details are not written to disk",
  } as unknown as EmailMessage["data"];
}

/** Writes one message as a JSON file and returns the path written. Throws on a write failure; never swallows one. */
export function writeOutbox(message: EmailMessage, options: OutboxOptions = {}): string {
  const dir = options.dir ?? DEFAULT_OUTBOX_DIR;
  const now = options.now ?? (() => new Date());
  const id = (options.idFactory ?? defaultId)();
  const stamp = now();

  mkdirSync(dir, { recursive: true });

  // LF3 and ADR-0028: a requester's details are never written to disk in
  // development. The outbox keeps that a lead_received email was sent, to
  // whom, when and for which tenant, and withholds the request and its
  // Reply-To (the requester's own address).
  // Issue #177 (ruling 2026-11-12, S9): the buyer's details in the owner's
  // order email are withheld the same way, with the buyer's Reply-To.
  const withheld = message.template === "lead_received" || message.template === "shop_order_paid";
  const record: OutboxRecord = {
    to: message.to,
    replyTo: withheld ? null : "replyTo" in message ? (message.replyTo ?? null) : null,
    template: message.template,
    data: message.template === "lead_received" ? leadReceivedOutboxData(message.data) : message.template === "shop_order_paid" ? shopOrderOutboxData(message.data) : message.data,
    sentAt: stamp.toISOString(),
    marker: "TEST",
    ...(withheld ? {} : { html: renderMailHtml(message) }),
  };

  const filename = `${stamp.toISOString().replace(/[:.]/g, "-")}-${message.template}-${id}.json`;
  const path = join(dir, filename);
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", "utf8");
  return path;
}
