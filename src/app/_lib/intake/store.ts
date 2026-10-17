import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { z } from "zod";
import { INTAKE_TRADES, type IntakeTradeId, type TradeIntakeData } from "./schema";

/**
 * The trade intake store: one record per /start submission. ADR-0031.
 *
 * Every record holds a real name, email and phone number. Nothing here logs.
 *
 * Backends (ADR-0017; `DATA_BACKEND` read once, at module load):
 *   - files: one JSON file per submission under `data/intake/` (gitignored,
 *     like `data/interest/`), or `NORTHLIGHT_INTAKE_DIR`.
 *   - postgres: `trade_intake_requests` (0028, NOT APPLIED). Not wired yet:
 *     the `Db` provider exposes named tables only, and adding one is a change
 *     in `src/lib/providers/db/` (integrations-engineer). `TradeIntakeTable`
 *     below is the shape that member should take, and `./row.ts` holds its
 *     column mapping. Until it exists,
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

/** The table shape a postgres adapter implements (0028). */
export interface TradeIntakeTable {
  insert(record: TradeIntakeRecord): Promise<{ id: string }>;
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<StoredIntake[]>;
}

export function defaultIntakeDir(): string {
  return process.env.NORTHLIGHT_INTAKE_DIR ?? join(process.cwd(), "data/intake");
}

function fileNameFor(at: Date): string {
  const stamp = at.toISOString().replace(/[:.]/g, "-");
  return `${stamp}-${randomUUID().slice(0, 8)}.json`;
}

/** The files backend. `dir` is read on each call, so a test can point it at a temp directory. */
export function filesIntakeStore(dir: () => string = defaultIntakeDir): TradeIntakeTable {
  return {
    async insert(record) {
      const root = dir();
      mkdirSync(root, { recursive: true });
      const name = fileNameFor(new Date(record.submittedAt));
      writeFileSync(join(root, name), JSON.stringify(record, null, 2) + "\n", { encoding: "utf8", flag: "wx" });
      return { id: name };
    },
    async listForOps() {
      const root = dir();
      if (!existsSync(root)) return [];
      const names = readdirSync(root, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
        .map((entry) => entry.name);
      return names.map((name) => readIntakeFile(root, name)).sort(newestFirst);
    },
  };
}

function newestFirst(a: StoredIntake, b: StoredIntake): number {
  const byTime = b.submittedAt.localeCompare(a.submittedAt);
  return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
}

const TRADE_IDS = INTAKE_TRADES.map((t) => t.id) as [IntakeTradeId, ...IntakeTradeId[]];

/** What a stored file must hold. A file that fails lists as unreadable, never as a guessed request. */
const StoredRecord = z.object({
  businessName: z.string(),
  trade: z.enum(TRADE_IDS),
  website: z.string().nullable(),
  ownerName: z.string(),
  email: z.string(),
  phone: z.string(),
  acceptsTexts: z.boolean(),
  city: z.string(),
  towns: z.array(z.string()),
  services: z.array(z.string()),
  hours: z.string().nullable(),
  emergency: z.enum(["yes", "no"]).nullable(),
  license: z.string().nullable(),
  notes: z.string().nullable(),
  consentEmail: z.literal(true),
  submittedAt: z.string(),
});

function readIntakeFile(dir: string, name: string): StoredIntake {
  try {
    const parsed = StoredRecord.safeParse(JSON.parse(readFileSync(join(dir, name), "utf8")));
    if (!parsed.success) throw new Error("the file does not match the intake record shape");
    return { ...parsed.data, id: name, error: null };
  } catch (err) {
    return {
      businessName: "",
      trade: "plumbing",
      website: null,
      ownerName: "",
      email: "",
      phone: "",
      acceptsTexts: false,
      city: "",
      towns: [],
      services: [],
      hours: null,
      emergency: null,
      license: null,
      notes: null,
      consentEmail: true,
      submittedAt: "",
      id: name,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

/** The store for a backend, or null when that backend cannot hold submissions yet. */
export function intakeStoreFor(backend: DataBackend = BACKEND): TradeIntakeTable | null {
  if (backend === "files") return filesIntakeStore();
  // The wiring commit returns `storeDb().tradeIntake` here and flips
  // INTAKE_POSTGRES_WIRED. Until then postgres has no store.
  return null;
}

/** The backend this process stores to. */
export function currentIntakeBackend(): DataBackend {
  return BACKEND;
}
