import { selectDataBackend, storeDb, type DataBackend } from "@/app/_lib/data-backend";
import type { Db, RetentionPurgeCounts } from "@/lib/providers/db";

/**
 * Request retention (issue #39, approved by Brendan 2026-10-17): a home page
 * waitlist request (`interest_submissions`) and a start form request
 * (`trade_intake_requests`) are kept 180 days from when they were sent,
 * unless the sender became a customer (docs/legal/privacy.md, "How long we
 * keep it"). The daily cron (`/api/cron/intake-purge`, CRON_SECRET) runs this:
 *
 *   1. FILES MODE IS A NO-OP. Local dev and screenshots store requests as
 *      files under data/; nothing here deletes a file.
 *   2. FAIL CLOSED. Both tables must answer `canDelete` (migration 0034)
 *      before either is touched. If one does not, nothing is deleted and the
 *      run reports `no_delete_grant`.
 *   3. Purge each table: every row sent before the cutoff whose email is not
 *      a customer's (`RetentionPurgeCounts` in the db types).
 *
 * A refusal or a failure reaches the operator through the `alert` the cron
 * handler passes in (the alert names live only there). Counts only: nothing
 * here returns or logs a business, an email or an id.
 */

export const INTAKE_RETENTION_DAYS = 180;
const DAY_MS = 24 * 60 * 60 * 1000;

export type IntakePurgeReason = "no_delete_grant" | "failed";

export type IntakePurgeOutcome =
  | { readonly status: "files_backend" }
  | { readonly status: "purged"; readonly interest: RetentionPurgeCounts; readonly intake: RetentionPurgeCounts }
  | { readonly status: "no_delete_grant"; readonly alerted: boolean }
  | { readonly status: "failed"; readonly error: string; readonly alerted: boolean };

export interface IntakePurgeDeps {
  readonly backend: DataBackend;
  readonly db: () => Db;
  now(): Date;
  /** Sends the counts-free alert; returns whether it sent. Absent, nothing sends. */
  readonly alert?: ((reason: IntakePurgeReason, checkedAt: Date) => Promise<boolean>) | null;
}

export function defaultIntakePurgeDeps(): IntakePurgeDeps {
  return { backend: selectDataBackend(), db: storeDb, now: () => new Date(), alert: null };
}

/** The first instant a request is kept: anything sent before it is past retention. */
export function intakeRetentionCutoff(now: Date): Date {
  return new Date(now.getTime() - INTAKE_RETENTION_DAYS * DAY_MS);
}

async function alertOf(deps: IntakePurgeDeps, reason: IntakePurgeReason, at: Date): Promise<boolean> {
  if (!deps.alert) return false;
  try {
    return await deps.alert(reason, at);
  } catch {
    return false;
  }
}

function errorName(error: unknown): string {
  if (!(error instanceof Error)) return "unknown";
  const kind = (error as { kind?: unknown }).kind;
  return typeof kind === "string" ? `${error.name}.${kind}` : error.name;
}

export async function runIntakePurge(deps: IntakePurgeDeps): Promise<IntakePurgeOutcome> {
  if (deps.backend !== "postgres") return { status: "files_backend" };
  const now = deps.now();
  try {
    const db = deps.db();
    const [interestOk, intakeOk] = await Promise.all([db.interest.canDelete(), db.tradeIntake.canDelete()]);
    if (!interestOk || !intakeOk) {
      return { status: "no_delete_grant", alerted: await alertOf(deps, "no_delete_grant", now) };
    }
    const cutoff = intakeRetentionCutoff(now).toISOString();
    const interest = await db.interest.purgeSubmittedBefore(cutoff);
    const intake = await db.tradeIntake.purgeSubmittedBefore(cutoff);
    return { status: "purged", interest, intake };
  } catch (error) {
    return { status: "failed", error: errorName(error), alerted: await alertOf(deps, "failed", now) };
  }
}
