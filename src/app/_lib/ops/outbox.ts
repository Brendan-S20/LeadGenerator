import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { OutboxRecord } from "@/lib/providers/email";
import { jsonFileNames } from "./dirs";
import { defaultOpsRoots, type OpsRoots } from "./roots";

/**
 * The dev outbox, newest first. This is the stand-in inbox the fake
 * transactional email provider writes to, and `data/outbox/README.md` already
 * names "any dev tool the back-house builds to list this directory" as an
 * intended reader, so the record shape is a contract and the `OutboxRecord`
 * type is imported rather than restated.
 *
 * Transactional only, INV-8. There is no cold-outreach template in the closed
 * union this reads, so there is nothing here that could list one, and this
 * console must never become the place someone adds a send button.
 *
 * A `magic_link` body contains a live sign-in link for a customer's account.
 * That is the sharpest reason the whole console is gated, and the reason the
 * body is shown collapsed rather than printed in the listing.
 */

export interface OutboxRow {
  file: string;
  to: string;
  template: string;
  sentAt: string;
  marker: string;
  /** Pretty-printed record, for the collapsed body view. */
  body: string;
  error: string | null;
}

export function listOutbox(roots: OpsRoots = defaultOpsRoots()): OutboxRow[] {
  const rows = jsonFileNames(roots.outboxRoot).map((file) => read(roots.outboxRoot, file));
  return rows.sort((a, b) => {
    const byTime = b.sentAt.localeCompare(a.sentAt);
    return byTime !== 0 ? byTime : b.file.localeCompare(a.file);
  });
}

/**
 * A magic-link record's URL is a live sign-in credential for a customer's
 * account, not data. The console lists that the send happened; it never
 * re-serves the credential (compliance F3, 2026-09-22). Any field whose
 * value parses as a URL with a query string is replaced with its origin,
 * path and the marker, so the row stays diagnosable without being usable.
 */
function redactLiveCredentials(record: OutboxRecord): unknown {
  return JSON.parse(
    JSON.stringify(record, (_key, value) => {
      if (typeof value !== "string") return value;
      try {
        const url = new URL(value);
        if (url.search.length > 1) {
          return `${url.origin}${url.pathname}?[redacted: live credential, see the store file on disk]`;
        }
        return value;
      } catch {
        return value;
      }
    }),
  );
}

function read(dir: string, file: string): OutboxRow {
  try {
    const raw = readFileSync(join(dir, file), "utf8");
    const record = JSON.parse(raw) as OutboxRecord;
    return {
      file,
      to: record.to,
      template: record.template,
      sentAt: record.sentAt,
      marker: record.marker,
      body: JSON.stringify(redactLiveCredentials(record), null, 2),
      error: null,
    };
  } catch (err) {
    return {
      file,
      to: "",
      template: "",
      sentAt: "",
      marker: "",
      body: "",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
