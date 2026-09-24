/**
 * Rules both implementations share, so the fake and postgres cannot drift on
 * them: the generation-status derivation the ops console reads, the ready-site
 * tiebreak, uuid shape, and the ops sign-in failure window. Plus mirrors of the schema's CHECK constraints
 * that the fake enforces, so a unit test fails the same way the database
 * would for the common mistakes.
 *
 * The mirrors are a subset, not a proof. ADR-0017's test posture stands: a
 * green unit test against the fake proves nothing about the real constraints,
 * triggers or foreign keys, which only the scratch-Postgres integration tests
 * and the queen's live run exercise.
 */

import type { GenerationStatus, SiteRow, SiteSummary, SuppressionReason, TenantStatus, SubscriptionState } from "./types";
import type { TierId } from "../billing/tiers";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string): boolean {
  return UUID.test(value);
}

/**
 * The served site among a tenant's rows: the lowest-version `ready` row. At
 * most one exists in steady state (ADR-0012 decision 2); if two instances
 * both flip inside the race window, the lowest version is the one both agree
 * to keep and the other supersedes itself.
 */
export function pickReady<T extends Pick<SiteRow, "status" | "version">>(sites: readonly T[]): T | null {
  let best: T | null = null;
  for (const site of sites) {
    if (site.status !== "ready") continue;
    if (best === null || site.version < best.version) best = site;
  }
  return best;
}

export function pickLatestFailure<T extends Pick<SiteRow, "status" | "version">>(sites: readonly T[]): T | null {
  let best: T | null = null;
  for (const site of sites) {
    if (site.status !== "qa_failed") continue;
    if (best === null || site.version > best.version) best = site;
  }
  return best;
}

/** See `GenerationStatus` in `types.ts` for the rule this implements. */
export function deriveGeneration(sites: readonly SiteSummary[]): {
  generation: GenerationStatus;
  readySite: SiteSummary | null;
  latestFailure: SiteSummary | null;
} {
  const readySite = pickReady(sites);
  const latestFailure = pickLatestFailure(sites);
  if (readySite) return { generation: "ready", readySite, latestFailure };
  let newest: SiteSummary | null = null;
  for (const site of sites) if (newest === null || site.version > newest.version) newest = site;
  const generation: GenerationStatus =
    newest === null ? "none" : newest.status === "generating" ? "generating" : newest.status === "qa_failed" ? "failed" : "none";
  return { generation, readySite: null, latestFailure };
}

// ------------------------------------------------ ops sign-in gate state

/**
 * INV-28 clause 4's rolling window and clause 5's retention horizon, one
 * value: failures count for 24 hours and `opsSigninFailures.deleteExpired`
 * removes them after. The sign-in path counts from `now` minus this.
 */
export const OPS_SIGNIN_FAILURE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The instant before which a failure row is expired. Shared so both implementations cut identically. */
export function opsSigninFailureHorizon(now: Date): Date {
  return new Date(now.getTime() - OPS_SIGNIN_FAILURE_WINDOW_MS);
}

export function isValidInstant(value: Date): boolean {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

// ------------------------------------------------ CHECK mirrors (fake only)

export const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;
export const SUPPRESSION_SOURCE_PATTERN = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;

export const TENANT_STATUS_SET: ReadonlySet<TenantStatus> = new Set([
  "preview",
  "publishing",
  "live",
  "paused",
  "offboarding",
  "closed",
]);
export const SUBSCRIPTION_STATE_SET: ReadonlySet<SubscriptionState> = new Set(["none", "claimed", "active", "past_due", "canceled"]);
export const TIER_SET: ReadonlySet<TierId> = new Set(["foundation", "growth", "command"]);
export const SUPPRESSION_REASON_SET: ReadonlySet<SuppressionReason> = new Set(["unsubscribe", "hard_bounce", "complaint", "operator"]);

/** 0006's `normalized_email` CHECK, clause for clause. */
export function suppressionEmailPasses(value: string): boolean {
  return (
    value.length >= 3 &&
    value.length <= 320 &&
    value.indexOf("@") > 0 &&
    !value.endsWith("@") &&
    !/[\s\u0000-\u001f\u007f]/.test(value)
  );
}

/** 0004's `tenants_preview_proof_no_gbp_live` CHECK. */
export function previewProofPasses(proof: unknown): boolean {
  if (proof === null || proof === undefined || typeof proof !== "object") return true;
  const p = proof as { aggregateProvenance?: unknown; reviews?: unknown };
  if (p.aggregateProvenance === "gbp_live") return false;
  if (Array.isArray(p.reviews)) {
    for (const review of p.reviews) {
      if (review && typeof review === "object" && (review as { provenance?: unknown }).provenance === "gbp_live") return false;
    }
  }
  return true;
}
