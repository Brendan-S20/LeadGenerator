import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import type { Db } from "@/lib/providers/db/types";
import type { TradeIntakeData } from "./schema";

/**
 * The trade intake store's write side: one record per /start submission.
 * ADR-0032. The read side, a list across every request, is the operator
 * console's and lives behind the ops fence in `src/app/_lib/ops/intake.ts`
 * (ADR-0017, `src/app/_lib/ops/fence.test.ts`).
 *
 * Every record holds a real name, email and phone number. Nothing here logs.
 *
 * Backends (ADR-0017; `DATA_BACKEND` read once, at module load):
 *   - files: one JSON file per submission under `data/intake/` (gitignored,
 *     like `data/interest/`), or `NORTHLIGHT_INTAKE_DIR`.
 *   - postgres: `trade_intake_requests` (0028, applied 2026-10-17) through
 *     `Db.tradeIntake`, the way `/api/interest` uses `Db.interest`. The
 *     table's identity is a uuid; the files backend's was the file name.
 */

const BACKEND = selectDataBackend();

export interface TradeIntakeRecord extends Omit<TradeIntakeData, "street"> {
  /** Issue #484 (0072). Absent on records written before the form asked. */
  street?: string | null;
  submittedAt: string;
  /** Set only for the operator's own test submissions (the /start internal mark). Absent otherwise. */
  isTest?: boolean;
}

/**
 * One stored submission as ops reads it. `error` is set when a file or row
 * could not be read. `state` is null on requests sent before the form asked.
 */
export interface StoredIntake extends Omit<TradeIntakeRecord, "state" | "street"> {
  id: string;
  error: string | null;
  state: string | null;
  /** Issue #484 (0072). Absent on requests sent before the form asked. */
  street?: string | null;
}

/** What /start writes through. */
export interface TradeIntakeWriter {
  insert(record: TradeIntakeRecord): Promise<{ id: string }>;
}

export function defaultIntakeDir(): string {
  return process.env.NORTHLIGHT_INTAKE_DIR ?? join(process.cwd(), "data/intake");
}

function fileNameFor(at: Date): string {
  const stamp = at.toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomUUID().slice(0, 8)}.json`;
}

/** The files backend. `dir` is read on each call, so a test can point it at a temp directory. */
export function filesIntakeStore(dir: () => string = defaultIntakeDir): TradeIntakeWriter {
  return {
    async insert(record) {
      const root = dir();
      mkdirSync(root, { recursive: true });
      const name = fileNameFor(new Date(record.submittedAt));
      writeFileSync(join(root, name), JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
      return { id: name };
    },
  };
}

/** The postgres backend. `db` is resolved on each call, so a test can install a fake. */
export function postgresIntakeStore(db: () => Db = storeDb): TradeIntakeWriter {
  return {
    async insert(record) {
      const row = await db().tradeIntake.insert(record);
      return { id: row.id };
    },
  };
}

/** The store for a backend. */
export function intakeStoreFor(backend: DataBackend = BACKEND): TradeIntakeWriter {
  return backend === "postgres" ? postgresIntakeStore() : filesIntakeStore();
}

/** The backend this process stores to. */
export function currentIntakeBackend(): DataBackend {
  return BACKEND;
}
