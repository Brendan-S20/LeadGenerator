/**
 * The #96 fixture purge's shared rules, for both adapters. Migration 0038.
 *
 * `purge_allowlisted_fixtures(p_execute boolean default false, p_slugs text[])`
 * is the database's; the adapters only call it (postgres) or mirror its dry
 * run (fake). The lists below mirror the constants in the function body, and
 * `fixture-purge.test.ts` reads the migration to prove they agree. They are
 * not the guard: the database refuses a kept or unlisted slug whatever this
 * module says. They let the caller refuse first, before anything is sent.
 */

import { z } from "zod";
import { DbError } from "./errors";
import type { FixturePurgeArgs, FixturePurgeRow } from "./types";

export const PURGE_ALLOWLISTED_FIXTURES_RPC = "purge_allowlisted_fixtures";

/** Brendan's written Go on #96. Exact slugs only. */
export const FIXTURE_PURGE_ALLOWLIST: readonly string[] = [
  "pb-held-insurance",
  "pb-held-none",
  "pb-accounting",
  "pb-bookkeeping",
  "pb-consulting",
  "pb-claim-open",
  "pb-held-law",
  "alpha-roofing",
  "settle-roofing",
];

/** Kept forever. Refused even if someone adds them to the allowlist. */
export const FIXTURE_PURGE_KEEP: readonly string[] = ["vandenberg-roofing", "brendan-test-roofing"];

/** The one blocker exception: settle-roofing's fixture attestations, at the count the #96 dry run showed. */
export const SETTLE_EXCEPTION = {
  slug: "settle-roofing",
  blocker: "fact_attestations",
  attestations: 26,
  note: "fixture cleanup for #96 settle-roofing exception",
} as const;

export const FIXTURE_PURGE_SLUGS_MAX = 20;

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** `execute` is true only for an exact `true`; `slugs` absent or 1 to 20 well-formed slugs. Throws `invalid_request` otherwise. */
export function fixturePurgeArgs(op: string, args: FixturePurgeArgs | undefined): { execute: boolean; slugs: string[] | null } {
  const raw = (args ?? {}) as { execute?: unknown; slugs?: unknown };
  if (raw.slugs === undefined) return { execute: raw.execute === true, slugs: null };
  if (
    !Array.isArray(raw.slugs) ||
    raw.slugs.length < 1 ||
    raw.slugs.length > FIXTURE_PURGE_SLUGS_MAX ||
    !raw.slugs.every((s): s is string => typeof s === "string" && SLUG.test(s))
  ) {
    throw new DbError("invalid_request", op, {}, `slugs must be 1 to ${FIXTURE_PURGE_SLUGS_MAX} lowercase slugs.`);
  }
  return { execute: raw.execute === true, slugs: [...new Set(raw.slugs)] };
}

/** Why a slug may not be asked for at all, or null when it may. */
export function fixtureSlugRefusal(slug: string): "keep" | "not_allowlisted" | null {
  if (FIXTURE_PURGE_KEEP.includes(slug)) return "keep";
  if (!FIXTURE_PURGE_ALLOWLIST.includes(slug)) return "not_allowlisted";
  return null;
}

const Raw = z
  .object({
    slug: z.string().min(1),
    tenant_id: z.string().uuid().nullable(),
    outcome: z.enum(["would_purge", "purged", "skipped", "refused", "absent", "failed"]),
    reasons: z.array(z.string().min(1)),
  })
  .strict();

function malformed(op: string, detail: string): DbError {
  return new DbError("malformed_response", op, {}, detail);
}

const EXCEPTION_REASON = `exception:${SETTLE_EXCEPTION.blocker}:${SETTLE_EXCEPTION.attestations}`;

/**
 * Parses the function's answer. Refuses, as `malformed_response`: a row not
 * of the declared shape; a slug listed twice; a dry run row claiming `purged`
 * or `failed`; any row deleting a kept or unlisted slug; a `refused` row for
 * an allowlisted slug; a `would_purge` or `purged` row with a reason other
 * than the settle exception on settle-roofing; a `skipped`, `refused` or
 * `absent` row with no reason; a `failed` row whose reason is not a
 * `sqlstate:` code.
 */
export function fixturePurgeRowsFrom(op: string, execute: boolean, data: unknown): FixturePurgeRow[] {
  const parsed = z.array(Raw).safeParse(data ?? []);
  if (!parsed.success) {
    const path = parsed.error.issues[0]?.path.join(".") || "(root)";
    throw malformed(op, `Unexpected shape at ${path}.`);
  }
  const rows = parsed.data;
  if (new Set(rows.map((r) => r.slug)).size !== rows.length) throw malformed(op, "A slug is listed twice.");
  return rows.map((r) => {
    const refusal = fixtureSlugRefusal(r.slug);
    if (!execute && (r.outcome === "purged" || r.outcome === "failed")) throw malformed(op, "A dry run reported a deletion attempt.");
    if (refusal !== null && r.outcome !== "refused") throw malformed(op, "A kept or unlisted slug was not refused.");
    if (refusal === null && r.outcome === "refused") throw malformed(op, "An allowlisted slug was refused.");
    if ((r.outcome === "skipped" || r.outcome === "refused" || r.outcome === "absent") && r.reasons.length === 0) {
      throw malformed(op, "A held slug carries no reason.");
    }
    if (r.outcome === "would_purge" || r.outcome === "purged") {
      const exception = r.slug === SETTLE_EXCEPTION.slug && r.reasons.length === 1 && r.reasons[0] === EXCEPTION_REASON;
      if (r.reasons.length > 0 && !exception) throw malformed(op, "A purgeable slug carries a reason.");
    }
    if (r.outcome === "failed" && !(r.reasons.length === 1 && /^sqlstate:[0-9A-Z]{5}$/.test(r.reasons[0]!))) {
      throw malformed(op, "A failed slug carries no sqlstate.");
    }
    return { slug: r.slug, tenantId: r.tenant_id, outcome: r.outcome, reasons: [...r.reasons] };
  });
}
