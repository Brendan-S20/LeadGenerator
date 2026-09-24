import { z } from "zod";

/**
 * The suppression event shape, shared by both backends and the backfill. The
 * table in `supabase/migrations/0006_suppression.sql` mirrors it column for
 * column. Re-exported from `./store.ts`, which is the import surface callers
 * use; this module exists only so the two backends can share the schema
 * without importing the facade that imports them.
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

export interface AppendSuppressionInput {
  /** Raw or normalized; normalized here either way. */
  email: string;
  reason: SuppressionReason;
  source: SuppressionSource;
  /** Defaults to now. */
  occurredAt?: Date;
}
