import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import type { TradeIntakeData } from "./schema";

/**
 * The trade intake store's write side: one record per /start submission.
 * ADR-0031. The read side, a list across every request, is the operator
 * console's and lives behind the ops fence in `src/app/_lib/ops/intake.ts`
 * (ADR-0017, `src/app/_lib/ops/fence.test.ts`).
 *
 * Every record holds a real name, email and phone number. Nothing here logs.
 *
 * Backends (ADR-0017; `DATA_BACKEND` read once, at module load):
 *   - files: one JSON file per submission under `data/intake/` (gitignored,
 *     like `data/interest/`), or `NORTHLIGHT_INTAKE_DIR`.
 *   - postgres: `trade_intake_requests` (0028, NOT APPLIED). Not wired yet:
 *     the `Db` provider exposes named tables only, and adding one is a change
 *     in `src/lib/providers/db/` (integrations-engineer). `./row.ts` holds the
 *     column mapping that member uses. Until it exists,
 *     `intakeStoreFor("postgres")` is null, /start answers 404 in postgres
 *     mode whatever the flag says, and `flag.test.ts` keeps
 *     `START_FORM_LIVE` from turning on first.
 */

const BACKEND = selectDataBackend();

/** True once the postgres backend can store a submission. Flip in the commit that wires `Db.tradeIntake`. */
export const INTAKE_POSTGRES_WIRED = false as boolean;

export interface TradeIntakeRecord extends TradeIntakeData {
  submittedAt: string;
}

/** One stored submission as ops reads it. `error` is set when a file could not be parsed. */
export interface StoredIntake extends TradeIntakeRecord {
  id: string;
  error: string | null;
}

/** What /start writes through. The postgres member implements the same `insert`. */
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

/** The store for a backend, or null when that backend cannot hold submissions yet. */
export function intakeStoreFor(backend: DataBackend = BACKEND): TradeIntakeWriter | null {
  if (backend === "files") return filesIntakeStore();
  // The wiring commit returns `storeDb().tradeIntake` here and flips
  // INTAKE_POSTGRES_WIRED. Until then postgres has no store.
  return null;
}

/** The backend this process stores to. */
export function currentIntakeBackend(): DataBackend {
  return BACKEND;
}
