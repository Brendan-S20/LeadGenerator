import { mkdirSync, readdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";

/**
 * The interest store. Split out of `route.ts` because a Next.js Route Handler
 * file may only export the HTTP method handlers and a short, fixed list of
 * config fields; anything else fails the build ("does not match the required
 * types of a Next.js Route"). See `data/interest/README.md` for the shape.
 *
 * Every row holds a real name and a real email address. Nothing here logs.
 *
 * Backends (ADR-0017; `DATA_BACKEND` is read once, at module load; `root` is
 * the files backend's configuration and is ignored in postgres mode). Both
 * return Promises.
 *   - files: one JSON file per submission under `data/interest/`.
 *   - postgres: `interest_submissions` (0007, `state` from 0030, service role only). The file
 *     name was the files backend's only identity; the table's is a uuid.
 */

const BACKEND = selectDataBackend();

export interface InterestStoreRoot {
  interestRoot: string;
}

export function defaultInterestRoot(): InterestStoreRoot {
  return { interestRoot: process.env.NORTHLIGHT_INTEREST_DIR ?? join(process.cwd(), "data/interest") };
}

export interface InterestRecord {
  businessName: string;
  email: string;
  city?: string;
  /** Two letter code (ADR-0033). Absent on submissions from before the form asked. */
  state?: string;
  submittedAt: string;
}

/** One stored submission as the operator console reads it. `id` is the file
 * name in files mode and the row id in postgres mode. `error` is set when a
 * file could not be parsed; the row still lists so the operator sees it. */
export interface StoredInterest extends InterestRecord {
  id: string;
  error: string | null;
}

function fileNameFor(at: Date): string {
  const stamp = at.toISOString().replace(/[:.]/g, "-");
  const rand = Math.random().toString(36).slice(2, 8);
  return `${stamp}-${rand}.json`;
}

export async function writeInterestRecord(record: InterestRecord, root: InterestStoreRoot = defaultInterestRoot()): Promise<void> {
  if (BACKEND === "postgres") {
    await storeDb().interest.insert({
      businessName: record.businessName,
      email: record.email,
      city: record.city ?? null,
      state: record.state ?? null,
      submittedAt: record.submittedAt,
    });
    return;
  }
  mkdirSync(root.interestRoot, { recursive: true });
  const at = new Date(record.submittedAt);
  writeFileSync(join(root.interestRoot, fileNameFor(at)), JSON.stringify(record, null, 2) + "\n", "utf8");
}

/**
 * Every submission, newest first by `submittedAt`, id as the tiebreak. The
 * operator console's read; nothing on a request path lists interest.
 */
export async function listInterestRecords(root: InterestStoreRoot = defaultInterestRoot()): Promise<StoredInterest[]> {
  if (BACKEND === "postgres") {
    const rows = await storeDb().interest.listForOps();
    return rows.map((row) => ({
      id: row.id,
      businessName: row.businessName,
      email: row.email,
      ...(row.city ? { city: row.city } : {}),
      ...(row.state ? { state: row.state } : {}),
      submittedAt: row.submittedAt,
      error: null,
    }));
  }

  if (!existsSync(root.interestRoot)) return [];
  const names = readdirSync(root.interestRoot, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
    .map((entry) => entry.name);
  const rows = names.map((name) => readInterestFile(root.interestRoot, name));
  // Two submissions in the same millisecond are possible; the file name
  // carries a random suffix that makes the order at least stable.
  return rows.sort((a, b) => {
    const byTime = (b.submittedAt ?? "").localeCompare(a.submittedAt ?? "");
    return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
  });
}

function readInterestFile(dir: string, name: string): StoredInterest {
  try {
    const record = JSON.parse(readFileSync(join(dir, name), "utf8")) as InterestRecord;
    return { ...record, id: name, error: null };
  } catch (err) {
    return { businessName: "", email: "", submittedAt: "", id: name, error: err instanceof Error ? err.message : String(err) };
  }
}
