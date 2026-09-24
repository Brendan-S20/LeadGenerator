import { createHash, randomUUID } from "node:crypto";
import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, readdirSync, readFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { normalizeEmail } from "@/lib/providers/outbound";
import {
  SUPPRESSION_RECORD_VERSION,
  SuppressionEvent,
  type AppendSuppressionInput,
  type SuppressionStoreRoot,
} from "./schema";

/**
 * The files backend of the suppression list: the Phase 1 layout, unchanged.
 *
 *   data/suppression/<sha256 hex of the normalized address>/<stamp>-<id>.json
 *
 * One file per event, never rewritten. The directory name is the index;
 * hashing it keeps addresses out of file listings and path logs. Presence,
 * not content, answers the gate: a torn write that leaves a file behind still
 * suppresses, and a read error on an existing directory throws rather than
 * answering false. The facade in `./store.ts` carries the full INV-25
 * reasoning; this module is the synchronous implementation behind it and,
 * like the facade, has exactly one writer and no delete of any kind.
 */

export function addressKey(normalized: string): string {
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

export function eventFileName(event: SuppressionEvent): string {
  return `${event.occurredAt.replace(/[:.]/g, "-")}-${event.id}.json`;
}

/** Builds and validates one event. Shared with the postgres backend, so both
 * refuse exactly the same inputs. */
export function buildSuppressionEvent(input: AppendSuppressionInput): SuppressionEvent {
  return SuppressionEvent.parse({
    v: SUPPRESSION_RECORD_VERSION,
    id: randomUUID(),
    email: normalizeEmail(input.email),
    reason: input.reason,
    source: input.source,
    occurredAt: (input.occurredAt ?? new Date()).toISOString(),
  });
}

/**
 * Records one event, synchronously and durably, before returning: created
 * with the exclusive flag (no overwrite even on an id collision), fsynced,
 * then its directory fsynced.
 */
export function appendSuppression(input: AppendSuppressionInput, root: SuppressionStoreRoot): SuppressionEvent {
  const event = buildSuppressionEvent(input);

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
    // The record is written and synced; only the entry's durability across
    // power loss is platform dependent.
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

export function isSuppressed(email: string, root: SuppressionStoreRoot): boolean {
  return eventFilesFor(email, root).files.length > 0;
}

export function readSuppressionEvents(email: string, root: SuppressionStoreRoot): SuppressionEvent[] {
  const { dir, files } = eventFilesFor(email, root);
  return files.map((name) => SuppressionEvent.parse(JSON.parse(readFileSync(join(dir, name), "utf8")) as unknown));
}
