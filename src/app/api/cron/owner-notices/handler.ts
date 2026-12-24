import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { drainOwnerNotices, type DrainResult } from "@/app/_lib/owner-notices/drain";
import { appDrainDeps, appOutboxStore } from "@/app/_lib/owner-notices/wiring";
import type { OutboxStore } from "@/app/_lib/owner-notices/outbox";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { thrownKind } from "@/app/_lib/ops/write-audit";
import { isDbError } from "@/lib/providers/db/errors";
import { refusalBody } from "@/app/_lib/preview-gate";

/**
 * `GET /api/cron/owner-notices`, hourly (`vercel.json`): sends the owner
 * notices that are owed within 48 hours of a change (issues #64 and #69) and
 * retries the ones that did not go. Contract in `@/app/_lib/owner-notices/drain`.
 *
 * Bearer secret first (CRON_SECRET unset refuses everything with the shared
 * 404). Files mode is a 200 that does nothing. While every approval constant is
 * false the drain holds every row: it answers `held` counts and sends nothing.
 * A body is counts only, never a tenant, an address or a value. A run with a
 * failed or overdue notice is a 500 so withCronAlert reaches ops. Held rows are
 * not overdue (the drain does not count them). Table 0086 missing (a scratch or new database
 * yet) is a 200 `no_table`, not a 500: one failing hourly cron would send up to
 * 24 ops emails a day under the shared `ops-error:cron` slot and mask the other
 * crons. Any other thrown error is still a 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export type OwnerNoticesOutcome = { status: "files_backend" } | { status: "no_outbox" } | { status: "no_table" } | DrainResult;

export interface OwnerNoticesRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly backend: () => DataBackend;
  readonly store: () => OutboxStore | null;
  readonly drain: (store: OutboxStore) => Promise<DrainResult>;
  readonly log: (line: string) => void;
}

export function defaultOwnerNoticesRouteDeps(): OwnerNoticesRouteDeps {
  return {
    env: process.env,
    backend: () => selectDataBackend(),
    store: appOutboxStore,
    drain: (store) => drainOwnerNotices(appDrainDeps(store)),
    log: (line) => console.error(line),
  };
}

export async function runOwnerNotices(deps: OwnerNoticesRouteDeps): Promise<OwnerNoticesOutcome> {
  if (deps.backend() !== "postgres") return { status: "files_backend" };
  const store = deps.store();
  if (!store) return { status: "no_outbox" };
  try {
    return await deps.drain(store);
  } catch (err) {
    if (isMissingTable(err)) return { status: "no_table" };
    throw err;
  }
}

/** PostgREST PGRST205 (not in the schema cache) or Postgres 42P01 (undefined table), on the outbox only. */
export function isMissingTable(err: unknown): boolean {
  return isDbError(err) && err.op.startsWith("ownerNotices.") && (err.code === "PGRST205" || err.code === "42P01");
}

export async function handleOwnerNoticesCron(authorization: string | null, deps: OwnerNoticesRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  try {
    const outcome = await runOwnerNotices(deps);
    if (outcome.status !== "ran") return Response.json(outcome, { status: 200, headers: NO_STORE });
    const status = outcome.failed > 0 || outcome.overdue > 0 ? 500 : 200;
    return Response.json(outcome, { status, headers: NO_STORE });
  } catch (err) {
    deps.log(`[cron] owner notices run failed: ${thrownKind(err)}`);
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
}
