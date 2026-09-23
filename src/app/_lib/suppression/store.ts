import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { normalizeEmail, type SuppressionGate } from "@/lib/providers/outbound";

/**
 * The outbound suppression list, INV-25 items 3 to 5. Phase 1 file store; the
 * table in `supabase/migrations/0006_suppression.sql` mirrors it column for
 * column and takes over at the store swap.
 *
 * Append only, and not by convention. This module exports exactly one writer,
 * `appendSuppression`, and no delete, update, rewrite or clear path of any
 * kind. `store.test.ts` asserts the export list so a later edit that adds one
 * fails a test rather than a review. A deleted suppression record is an
 * address that gets mailed again, which is the failure INV-25 exists to stop.
 * Removing an address from this list is an out-of-band act on the disk, never
 * an application code path.
 *
 * Layout, one file per event, never rewritten:
 *
 *   data/suppression/<sha256 hex of the normalized address>/<stamp>-<id>.json
 *
 * The directory name is the index. `isSuppressed` hashes the normalized
 * address and asks whether that directory holds at least one event file: one
 * stat and one readdir, no scan of the whole list, and it is the same answer
 * however many events an address has. Hashing the directory name keeps
 * addresses out of file listings and path logs; the address itself is inside
 * the record, because INV-25 requires the list to record it.
 *
 * Keyed by address and nothing else. There is no prospect id, tenant id or
 * campaign id anywhere in the key or the record, so deleting or re-creating
 * a prospect record cannot touch it, and an address that matches no record of
 * ours (a forwarded message) is accepted the same as any other.
 *
 * Presence, not content, answers the gate. A torn write that leaves a file
 * behind still suppresses: every failure here errs toward not mailing. A read
 * error on an existing directory throws rather than returning false, for the
 * same reason; the outbound provider turns that into a refused send, never a
 * send.
 *
 * INV-25 also forbids selling, sharing or releasing a suppressed address. This
 * store has no export or list-everything read for that reason: the reads
 * answer questions about one address the caller already holds.
 */

export const SUPPRESSION_RECORD_VERSION = 1 as const;

/** Why an address stopped being mailed. Closed; the table's CHECK mirrors it. */
export const SuppressionReason = z.enum(["unsubscribe", "hard_bounce", "complaint", "operator"]);
export type SuppressionReason = z.infer<typeof SuppressionReason>;

/**
 * Where the request arrived from, as a short machine label ("unsubscribe_page",
 * "one_click", "reply", "operator_console"). Bounded to a label charset on
 * purpose: this field must never become a second place a free-text address or
 * a note about a person lands. The table's CHECK carries the same pattern.
 */
export const SuppressionSource = z.string().regex(/^[a-z0-9][a-z0-9_.:-]{0,63}$/, "source must be a short label");
export type SuppressionSource = z.infer<typeof SuppressionSource>;

/**
 * An address after normalization. Deliberately loose: an opt-out from an
 * address we would have trouble parsing is still an opt-out. The only refusals
 * are the ones that mean the string is not an address at all.
 */
export const SuppressedAddress = z
  .string()
  .min(3)
  .max(320)
  .refine((s) => s.indexOf("@") > 0 && s.lastIndexOf("@") < s.length - 1, "address must contain a local part and a domain")
  .refine((s) => !/[\s\u0000-\u001f\u007f]/.test(s), "address must not contain whitespace or control characters");

export const SuppressionEvent = z
  .object({
    v: z.literal(SUPPRESSION_RECORD_VERSION),
    id: z.string().uuid(),
    email: SuppressedAddress,
    reason: SuppressionReason,
    source: SuppressionSource,
    occurredAt: z.string().datetime(),
  })
  .strict();
export type SuppressionEvent = z.infer<typeof SuppressionEvent>;

export interface SuppressionStoreRoot {
  suppressionRoot: string;
}

export function defaultSuppressionRoot(): SuppressionStoreRoot {
  return {
    suppressionRoot: process.env.NORTHLIGHT_SUPPRESSION_DIR ?? join(process.cwd(), "data/suppression"),
  };
}

export interface AppendSuppressionInput {
  /** Raw or normalized; normalized here either way. */
  email: string;
  reason: SuppressionReason;
  source: SuppressionSource;
  /** Defaults to now. */
  occurredAt?: Date;
}

function addressKey(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

function eventFileName(event: SuppressionEvent): string {
  return `${event.occurredAt.replace(/[:.]/g, "-")}-${event.id}.json`;
}

/**
 * Records one suppression event, synchronously and durably, before returning.
 *
 * The file is created with the exclusive flag, so this cannot overwrite an
 * existing record even by an id collision, and it is fsynced (file, then its
 * directory) before the call returns. A caller that gets a return value from
 * here can tell the recipient the request is recorded; a caller that gets a
 * throw must not.
 */
export function appendSuppression(
  input: AppendSuppressionInput,
  root: SuppressionStoreRoot = defaultSuppressionRoot(),
): SuppressionEvent {
  const event = SuppressionEvent.parse({
    v: SUPPRESSION_RECORD_VERSION,
    id: randomUUID(),
    email: normalizeEmail(input.email),
    reason: input.reason,
    source: input.source,
    occurredAt: (input.occurredAt ?? new Date()).toISOString(),
  });

  const dir = join(root.suppressionRoot, addressKey(event.email));
  mkdirSync(dir, { recursive: true });

  const fd = openSync(join(dir, eventFileName(event)), "wx");
  try {
    writeSync(fd, JSON.stringify(event, null, 2) + "\n");
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  syncDirectory(dir);
  return event;
}

/** Makes the new directory entry durable. Linux supports fsync on a directory
 * descriptor; a platform that does not is a development machine, and the file
 * itself is already synced. */
function syncDirectory(dir: string): void {
  let fd: number | null = null;
  try {
    fd = openSync(dir, "r");
    fsyncSync(fd);
  } catch {
    // See above: the record is written and synced; only the entry's
    // durability across power loss is platform dependent.
  } finally {
    if (fd !== null) closeSync(fd);
  }
}

function eventFilesFor(email: string, root: SuppressionStoreRoot): { dir: string; files: string[] } {
  const dir = join(root.suppressionRoot, addressKey(normalizeEmail(email)));
  if (!existsSync(dir)) return { dir, files: [] };
  const files = readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name)
    .sort();
  return { dir, files };
}

/** The index read. True when any event exists for the normalized address. */
export function isSuppressed(email: string, root: SuppressionStoreRoot = defaultSuppressionRoot()): boolean {
  return eventFilesFor(email, root).files.length > 0;
}

/** Every recorded event for one address, oldest first. For audit and tests;
 * the gate never needs it. */
export function readSuppressionEvents(
  email: string,
  root: SuppressionStoreRoot = defaultSuppressionRoot(),
): SuppressionEvent[] {
  const { dir, files } = eventFilesFor(email, root);
  return files.map((name) => SuppressionEvent.parse(JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown));
}

/**
 * The store as the outbound provider's required `SuppressionGate`
 * dependency (STATE.md, sprint 2026-09-23-j). Reads through on every call, no
 * cache: a cached "not suppressed" is a mailed opt-out.
 */
export function suppressionGate(root: SuppressionStoreRoot = defaultSuppressionRoot()): SuppressionGate {
  return {
    isSuppressed: async (email: string) => isSuppressed(email, root),
  };
}
