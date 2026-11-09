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
 * A live link in an outbox record is a credential, not data: a magic link
 * signs a customer in, a `/u/<token>` photo link writes into a customer's
 * account, and a preview share link carries its token in the query. The
 * console lists that the send happened; it never re-serves the credential
 * (compliance F3, 2026-09-22; slice B ruling B2, 2026-09-25).
 *
 * So in EVERY string field, every http or https URL, whole or inside a text
 * body, whose path begins `/u/` or that carries a query string becomes its
 * origin, its first path segment and the marker. What stays is enough to
 * diagnose (which host, which kind of link) and not enough to use. Any other
 * URL is left as written.
 */
export const REDACTION_MARKER = "[redacted: live credential, see the store file on disk]";

const URL_IN_TEXT = /https?:\/\/[^\s"'<>]+/gi;

function redactUrl(raw: string): string {
  // Sentence punctuation is not part of a link.
  const trail = /[.,;:!)\]]+$/.exec(raw)?.[0] ?? "";
  const candidate = trail ? raw.slice(0, -trail.length) : raw;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return raw;
  }
  const live = url.pathname.startsWith("/u/") || candidate.includes("?");
  if (!live) return raw;
  const first = url.pathname.split("/").filter(Boolean)[0];
  return `${url.origin}/${first ? `${first}/` : ""}${REDACTION_MARKER}${trail}`;
}

export function redactLiveLinks(text: string): string {
  return text.replace(URL_IN_TEXT, (match) => redactUrl(match));
}

function redactLiveCredentials(record: OutboxRecord): unknown {
  // Issue #126: the branded `html` part is derived from `data.text`, so the
  // console lists the record without it; the words are already in the body.
  const { html: _html, ...rest } = record;
  return JSON.parse(JSON.stringify(rest, (_key, value) => (typeof value === "string" ? redactLiveLinks(value) : value)));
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
