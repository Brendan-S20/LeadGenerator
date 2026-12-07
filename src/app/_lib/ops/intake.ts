import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { INTAKE_TRADES, isOtherTrade, type IntakeTradeId, type OtherTradeValue } from "@/app/_lib/intake/schema";
import { currentIntakeBackend, defaultIntakeDir, type StoredIntake } from "@/app/_lib/intake/store";
import { storeDb, type DataBackend } from "@/app/_lib/data-backend";
import type { Db } from "@/lib/providers/db/types";

/**
 * Start requests (/start, ADR-0032), newest first, for /ops/intake. Inside
 * the ops fence (ADR-0017): a list across every request is the operator
 * console's alone, so it lives here and nowhere on a request path.
 *
 * This stays a reader. Nothing here sends mail, creates a prospect or a
 * tenant, or writes a fact. Every field is what the owner typed, unconfirmed
 * until an operator checks it (ADR-0003, INV-9). These records carry a real
 * name, email and phone number, which is why the page is operator gated and
 * nothing here logs.
 */

/** The operator's read, over files or `trade_intake_requests` (0028). */
export interface TradeIntakeReader {
  /** OPS ONLY. Newest `submittedAt` first, id descending as the tiebreak. */
  listForOps(): Promise<StoredIntake[]>;
}

const TRADE_IDS = INTAKE_TRADES.map((t) => t.id) as [IntakeTradeId, ...IntakeTradeId[]];

/**
 * A stored `trade`: one of the form's trades, or an Other request
 * (`other: <description>`, issue #240), which ops reviews by hand. Anything
 * else, such as a trade the form no longer offers, lists as unreadable.
 */
const StoredTradeField = z.union([
  z.enum(TRADE_IDS),
  z.string().refine((t): t is OtherTradeValue => isOtherTrade(t)),
]);

/** What a stored file must hold. A file that fails lists as unreadable, never as a guessed request. */
const StoredRecord = z.object({
  businessName: z.string(),
  trade: StoredTradeField,
  website: z.string().nullable(),
  ownerName: z.string(),
  email: z.string(),
  phone: z.string(),
  acceptsTexts: z.boolean(),
  city: z.string(),
  // Requests sent before the form asked (0030) have none.
  state: z.string().nullable().default(null),
  towns: z.array(z.string()),
  services: z.array(z.string()),
  hours: z.string().nullable(),
  emergency: z.enum(["yes", "no"]).nullable(),
  license: z.string().nullable(),
  // Issue #484 (0072). Requests sent before the form asked have none.
  street: z.string().nullable().optional(),
  notes: z.string().nullable(),
  consentEmail: z.literal(true),
  submittedAt: z.string(),
  // 0069. Rows and files from before it have none.
  isTest: z.boolean().optional(),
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
    state: null,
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

/**
 * The postgres backend's read, through `Db.tradeIntake`. A row is checked
 * against the same shape as a file, so a trade the form no longer offers
 * lists as unreadable rather than as a guessed request.
 */
export function postgresIntakeReader(db: () => Db = storeDb): TradeIntakeReader {
  return {
    async listForOps() {
      const rows = await db().tradeIntake.listForOps();
      return rows.map((row) => {
        const parsed = StoredRecord.safeParse(row);
        if (!parsed.success) return unreadable(row.id, "the row does not match the intake record shape");
        return { ...parsed.data, id: row.id, error: null };
      });
    },
  };
}

/** The reader for a backend. */
export function intakeReaderFor(backend: DataBackend = currentIntakeBackend()): TradeIntakeReader {
  return backend === "postgres" ? postgresIntakeReader() : filesIntakeReader();
}

export interface IntakeView {
  backend: DataBackend;
  rows: StoredIntake[];
}

export async function loadIntakeView(backend: DataBackend = currentIntakeBackend()): Promise<IntakeView> {
  return { backend, rows: await intakeReaderFor(backend).listForOps() };
}
