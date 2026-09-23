/**
 * The dev outbound outbox, `data/outbound-outbox/`. A separate directory
 * from the transactional `data/outbox/` on purpose (INV-8): nothing that
 * lists one ever sees the other's mail. One JSON file per message, every
 * record marked `"TEST"`, because no real sender exists this sprint.
 *
 * The record holds the full recipient address and a live unsubscribe URL,
 * the same as the mail a recipient would get. It is local-only and must be
 * gitignored the way `data/outbox/` is.
 */

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CopyStatus, OutboundMessage, RecipientSource, RequiredFooter, SenderIdentity } from "./types";
import type { OutboundTemplateName } from "./templates";

export const DEFAULT_OUTBOUND_OUTBOX_DIR = join(process.cwd(), "data", "outbound-outbox");

export interface OutboundOutboxOptions {
  dir?: string;
  now?: () => Date;
  /** Injected so a test can assert on a predictable filename. */
  idFactory?: () => string;
}

export interface OutboundOutboxRecord {
  readonly messageId: string;
  readonly to: string;
  readonly template: OutboundTemplateName;
  readonly recipientSource: RecipientSource;
  readonly sender: SenderIdentity;
  readonly subject: string;
  readonly text: string;
  readonly html: string;
  readonly footer: RequiredFooter;
  readonly headers: OutboundMessage["headers"];
  readonly copyStatus: CopyStatus;
  readonly sentAt: string;
  readonly marker: "TEST";
}

function defaultId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Writes one message and returns its id and path. Throws on a write failure; never swallows one. */
export function writeOutboundOutbox(
  message: OutboundMessage,
  recipientSource: RecipientSource,
  options: OutboundOutboxOptions = {},
): { messageId: string; path: string } {
  const dir = options.dir ?? DEFAULT_OUTBOUND_OUTBOX_DIR;
  const stamp = (options.now ?? (() => new Date()))();
  const id = (options.idFactory ?? defaultId)();
  const messageId = `test_out_${id}`;

  mkdirSync(dir, { recursive: true });

  const record: OutboundOutboxRecord = {
    messageId,
    to: message.to,
    template: message.template,
    recipientSource,
    sender: message.sender,
    subject: message.subject,
    text: message.text,
    html: message.html,
    footer: message.footer,
    headers: message.headers,
    copyStatus: message.copyStatus,
    sentAt: stamp.toISOString(),
    marker: "TEST",
  };

  const path = join(dir, `${stamp.toISOString().replace(/[:.]/g, "-")}-${message.template}-${id}.json`);
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", "utf8");
  return { messageId, path };
}
