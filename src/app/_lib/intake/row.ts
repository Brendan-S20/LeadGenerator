import { z } from "zod";
import { INTAKE_TRADES, type IntakeTradeId } from "./schema";
import type { StoredIntake, TradeIntakeRecord } from "./store";

/**
 * One `trade_intake_requests` row (migration 0028), and the mapping both ways.
 * The postgres adapter (`TradeIntakeWriter` here, `TradeIntakeReader` in
 * `src/app/_lib/ops/intake.ts`) inserts `toIntakeRow(record)` and parses
 * what it reads with `IntakeRowRaw`, so the
 * column names live in one place. `row.test.ts` checks them against 0028.
 */

export const TRADE_INTAKE_TABLE = "trade_intake_requests";

const TRADE_IDS = INTAKE_TRADES.map((t) => t.id) as [IntakeTradeId, ...IntakeTradeId[]];

export const IntakeRowRaw = z.object({
  id: z.string().uuid(),
  business_name: z.string(),
  trade: z.enum(TRADE_IDS),
  website: z.string().nullable(),
  owner_name: z.string(),
  email: z.string(),
  phone: z.string(),
  accepts_texts: z.boolean(),
  city: z.string(),
  towns: z.array(z.string()),
  services: z.array(z.string()),
  hours: z.string().nullable(),
  emergency: z.enum(["yes", "no"]).nullable(),
  license: z.string().nullable(),
  notes: z.string().nullable(),
  consent_email: z.literal(true),
  submitted_at: z.string(),
});
export type IntakeRow = z.infer<typeof IntakeRowRaw>;

/** The columns an insert writes. `id` is the table's default. */
export type IntakeRowInsert = Omit<IntakeRow, "id">;

export const INTAKE_COLUMNS = Object.keys(IntakeRowRaw.shape) as ReadonlyArray<keyof IntakeRow>;

export function toIntakeRow(record: TradeIntakeRecord): IntakeRowInsert {
  return {
    business_name: record.businessName,
    trade: record.trade,
    website: record.website,
    owner_name: record.ownerName,
    email: record.email,
    phone: record.phone,
    accepts_texts: record.acceptsTexts,
    city: record.city,
    towns: [...record.towns],
    services: [...record.services],
    hours: record.hours,
    emergency: record.emergency,
    license: record.license,
    notes: record.notes,
    consent_email: record.consentEmail,
    submitted_at: record.submittedAt,
  };
}

/** A row as ops reads it. Postgres returns `submitted_at` in its own format; this keeps ISO 8601. */
export function fromIntakeRow(row: IntakeRow): StoredIntake {
  return {
    id: row.id,
    businessName: row.business_name,
    trade: row.trade,
    website: row.website,
    ownerName: row.owner_name,
    email: row.email,
    phone: row.phone,
    acceptsTexts: row.accepts_texts,
    city: row.city,
    towns: row.towns,
    services: row.services,
    hours: row.hours,
    emergency: row.emergency,
    license: row.license,
    notes: row.notes,
    consentEmail: row.consent_email,
    submittedAt: new Date(row.submitted_at).toISOString(),
    error: null,
  };
}
