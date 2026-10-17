import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { INTAKE_TRADES, type IntakeTradeId } from "@/app/_lib/intake/schema";
import { currentIntakeBackend, defaultIntakeDir, type StoredIntake } from "@/app/_lib/intake/store";
import type { DataBackend } from "@/app/_lib/data-backend";

/**
 * Start requests (/start, ADR-0031), newest first, for /ops/intake. Inside
 * the ops fence (ADR-0017): a list across every request is the operator
 * console's alone, so it lives here and nowhere on a request path.
 *
 * This stays a reader. Nothing here sends mail, creates a prospect or a
 * tenant, or writes a fact. Every field is what the owner typed, unconfirmed
 * until an operator checks it (ADR-0003, INV-9). These records carry a real
 * name, email and phone number, which is why the page is operator gated and
 * nothing here logs.
 */

/** The read a postgres member implements over `trade_intake_requests` (0028). */
export interface TradeIntakeReader {
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<StoredIntake[]>;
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

function unreadable(id: string, error: string): StoredIntake {
  return {
    id,
    error,
    businessName: "",
    trade: TRADE_IDS[0],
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
  };
}

function readIntakeFile(dir: string, name: string): StoredIntake {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(join(dir, name), "utf8"));
  } catch (err) {
    return unreadable(name, err instanceof Error ? err.message : String(err));
  }
  const parsed = StoredRecord.safeParse(raw);
  if (!parsed.success) return unreadable(name, "the file does not match the intake record shape");
  return { ...parsed.data, id: name, error: null };
}

function newestFirst(a: StoredIntake, b: StoredIntake): number {
  const byTime = b.submittedAt.localeCompare(a.submittedAt);
  return byTime !== 0 ? byTime : b.id.localeCompare(a.id);
}

/** The files backend's read. `dir` is read on each call, so a test can point it at a temp directory. */
export function filesIntakeReader(dir: () => string = defaultIntakeDir): TradeIntakeReader {
  return {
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

/** The reader for a backend, or null when it has none (postgres, until `Db.tradeIntake` exists). */
export function intakeReaderFor(backend: DataBackend = currentIntakeBackend()): TradeIntakeReader | null {
  if (backend === "files") return filesIntakeReader();
  return null;
}

export interface IntakeView {
  backend: DataBackend;
  /** False when this backend has no store, so nothing can have arrived. */
  wired: boolean;
  rows: StoredIntake[];
}

export async function loadIntakeView(backend: DataBackend = currentIntakeBackend()): Promise<IntakeView> {
  const reader = intakeReaderFor(backend);
  return { backend, wired: reader !== null, rows: reader ? await reader.listForOps() : [] };
}
