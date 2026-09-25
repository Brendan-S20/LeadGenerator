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
import type { EmailMessage } from "./templates";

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
}

function defaultId(): string {
  return Math.random().toString(36).slice(2, 10);
}

/** Writes one message as a JSON file and returns the path written. Throws on a write failure; never swallows one. */
export function writeOutbox(message: EmailMessage, options: OutboxOptions = {}): string {
  const dir = options.dir ?? DEFAULT_OUTBOX_DIR;
  const now = options.now ?? (() => new Date());
  const id = (options.idFactory ?? defaultId)();
  const stamp = now();

  mkdirSync(dir, { recursive: true });

  const record: OutboxRecord = {
    to: message.to,
    replyTo: "replyTo" in message ? message.replyTo : null,
    template: message.template,
    data: message.data,
    sentAt: stamp.toISOString(),
    marker: "TEST",
  };

  const filename = `${stamp.toISOString().replace(/[:.]/g, "-")}-${message.template}-${id}.json`;
  const path = join(dir, filename);
  writeFileSync(path, JSON.stringify(record, null, 2) + "\n", "utf8");
  return path;
}
