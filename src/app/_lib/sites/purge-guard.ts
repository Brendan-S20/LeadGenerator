import type { SubscriptionState } from "@/app/_lib/billing/state";
import type { TenantStatus } from "@/lib/providers/db/types";

/**
 * The purge guard's TypeScript half and the purge's shared shapes. ADR-0014
 * condition 2, INV-10. See `./purge.ts` for the whole design; the database
 * half is 0019's `tenant_purge_blockers` and `tenants_purge_guard`.
 *
 * Its own module so the files backend and the entry point share one guard,
 * and so a test can remove it and watch the protected cases go red.
 */

/** INV-10's window. 0019's `tenant_purges.retention_days` CHECK pins the same number. */
export const PURGE_RETENTION_DAYS = 90;

export const PURGE_LIMIT_DEFAULT = 25;
export const PURGE_LIMIT_MAX = 500;

export type PurgeOutcome = "would_purge" | "purged" | "skipped" | "failed";

/** One candidate considered by a run. `reasons` names blockers (skipped) or the error class (failed). */
export interface PurgeRow {
  readonly slug: string;
  readonly purgeAfter: string;
  readonly outcome: PurgeOutcome;
  readonly reasons: readonly string[];
}

export interface PurgeReport {
  readonly mode: "dry_run" | "execute";
  readonly rows: readonly PurgeRow[];
  readonly counts: Readonly<Record<PurgeOutcome, number>>;
}

export interface PurgeOptions {
  /** Deletes only when exactly `true`. Anything else is a dry run. */
  readonly execute?: boolean;
  /** Candidates considered per run, 1 to 500. */
  readonly limit?: number;
}

// ---------------------------------------------------------------- the guard

/**
 * What the files backend can see about one tenant, in the terms 0019's
 * `tenant_purge_blockers` uses. Postgres sees more (sessions, consent grants,
 * confirmed facts, attestations, owner media, photo links, a Google
 * connection); each of those exists only after a claim, which already blocks.
 */
export interface PurgeEvidence {
  readonly tenantStatus: TenantStatus;
  readonly customDomain: string | null;
  readonly ownerOnTenant: boolean;
  readonly subscription: SubscriptionEvidence | null;
}

export interface SubscriptionEvidence {
  readonly state: SubscriptionState;
  readonly accountId: string | null;
  readonly ownerEmail: string | null;
  readonly claimedAt: string | null;
  readonly receipts: number;
  readonly processedEventKeys: number;
  readonly activeSessionId: string | null;
  readonly startedAt: string | null;
  readonly publishedAt: string | null;
}

/**
 * Every reason this tenant may not be purged; empty when there is none. The
 * labels are 0019's, character for character, so a files-mode report and a
 * postgres-mode report read the same.
 */
export function purgeBlockers(evidence: PurgeEvidence): string[] {
  const out: string[] = [];
  if (evidence.tenantStatus !== "preview") out.push(`status:${evidence.tenantStatus}`);
  if (evidence.customDomain !== null) out.push("custom_domain");
  if (evidence.ownerOnTenant) out.push("owner");
  const sub = evidence.subscription;
  if (sub) {
    if (sub.state !== "none") out.push(`subscription:${sub.state}`);
    if (sub.accountId !== null || sub.ownerEmail !== null || sub.claimedAt !== null) out.push("claim");
    if (
      sub.receipts > 0 ||
      sub.processedEventKeys > 0 ||
      sub.activeSessionId !== null ||
      sub.startedAt !== null ||
      sub.publishedAt !== null
    ) {
      out.push("billing_history");
    }
  }
  return out;
}
