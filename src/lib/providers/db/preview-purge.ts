/**
 * The preview purge's shared rules, for both adapters. Migration 0019,
 * ADR-0014 condition 2, INV-10.
 *
 * `purge_unclaimed_previews(p_execute boolean default false, p_limit int)` is
 * the database's; the adapters only call it (postgres) or mirror its dry run
 * (fake). What is shared here: reading the caller's arguments, where only an
 * exact `true` deletes and a bad limit refuses before anything is sent, and
 * parsing the function's rows, where a dry run that reports a deletion is a
 * malformed answer, never passed on as a result.
 */

import { z } from "zod";
import { DbError } from "./errors";
import { PREVIEW_PURGE_LIMIT_DEFAULT, PREVIEW_PURGE_LIMIT_MAX, type PreviewPurgeArgs, type PreviewPurgeRow } from "./types";

export const PURGE_UNCLAIMED_PREVIEWS_RPC = "purge_unclaimed_previews";

/** `execute` is true only for an exact `true`; `limit` an integer 1 to 500. Throws `invalid_request` otherwise. */
export function previewPurgeArgs(op: string, args: PreviewPurgeArgs | undefined): { execute: boolean; limit: number } {
  const raw = (args ?? {}) as { execute?: unknown; limit?: unknown };
  const limit = raw.limit === undefined ? PREVIEW_PURGE_LIMIT_DEFAULT : raw.limit;
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > PREVIEW_PURGE_LIMIT_MAX) {
    throw new DbError("invalid_request", op, {}, `limit must be an integer from 1 to ${PREVIEW_PURGE_LIMIT_MAX}.`);
  }
  return { execute: raw.execute === true, limit };
}

/** One row as 0019's function returns it, through PostgREST. */
const PurgeRaw = z
  .object({
    candidate_id: z.string().uuid(),
    candidate_slug: z.string().min(1),
    candidate_purge_after: z.string().min(1),
    outcome: z.enum(["would_purge", "purged", "skipped", "failed"]),
    reasons: z.array(z.string().min(1)),
  })
  .strict();

function malformed(op: string, detail: string): DbError {
  return new DbError("malformed_response", op, {}, detail);
}

/**
 * Parses the function's answer. Refuses, as `malformed_response`: a row that
 * is not the declared shape (paths only in the message, never a value); a dry
 * run row claiming `purged` or `failed`; a `skipped` row with no reason; a
 * `would_purge` or `purged` row with one; a `failed` row whose reason is not a
 * `sqlstate:` code; more rows than the limit; a tenant listed twice.
 */
export function previewPurgeRowsFrom(op: string, execute: boolean, limit: number, data: unknown): PreviewPurgeRow[] {
  const parsed = z.array(PurgeRaw).safeParse(data ?? []);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw malformed(op, `Unexpected shape at ${path}.`);
  }
  const rows = parsed.data;
  if (rows.length > limit) throw malformed(op, "More rows than the limit.");
  if (new Set(rows.map((r) => r.candidate_id)).size !== rows.length) throw malformed(op, "A tenant is listed twice.");
  return rows.map((r, i) => {
    const at = new Date(r.candidate_purge_after);
    if (Number.isNaN(at.getTime())) throw malformed(op, `Unexpected shape at ${i}.candidate_purge_after.`);
    if (!execute && (r.outcome === "purged" || r.outcome === "failed")) throw malformed(op, "A dry run reported a deletion attempt.");
    if (r.outcome === "skipped" && r.reasons.length === 0) throw malformed(op, "A skipped tenant carries no reason.");
    if ((r.outcome === "would_purge" || r.outcome === "purged") && r.reasons.length > 0) throw malformed(op, "A purgeable tenant carries a reason.");
    if (r.outcome === "failed" && !(r.reasons.length === 1 && /^sqlstate:[0-9A-Z]{5}$/.test(r.reasons[0]!))) {
      throw malformed(op, "A failed tenant carries no sqlstate.");
    }
    return { tenantId: r.candidate_id, slug: r.candidate_slug, purgeAfter: at.toISOString(), outcome: r.outcome, reasons: [...r.reasons] };
  });
}
