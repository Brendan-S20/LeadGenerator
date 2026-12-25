import { selectDataBackend, type DataBackend } from "@/app/_lib/data-backend";
import { runDriftCheck, type DriftRunDeps, type DriftRunResult } from "@/app/_lib/gbp/drift";
import { buildGbpDriftDeps } from "@/app/_lib/gbp/drift-wiring";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { thrownKind } from "@/app/_lib/ops/write-audit";
import { refusalBody } from "@/app/_lib/preview-gate";
import { gbpAnyOn } from "@/app/_lib/test-site/switch";

/**
 * `GET /api/cron/gbp-drift`, daily (`vercel.json`): the Command drift check
 * (issue #64, slice 64-B). Read-only: it never writes to Google and sends no
 * email. Contract in `@/app/_lib/gbp/drift`.
 *
 * Same posture as `/api/cron/gbp-manager`: the bearer secret first (CRON_SECRET
 * unset refuses everything with the shared 404). While `GBP_ENABLED` is false
 * it answers 200 `disabled` before it builds a store or an adapter. Files mode
 * is a 200 that does nothing. A body is status words and counts, never a
 * tenant, id or value: the run result's `unread` list goes out as its length.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

export type GbpDriftOutcome = { status: "files_backend" } | { status: "no_deps" } | DriftRunResult;

export interface GbpDriftRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly backend: () => DataBackend;
  /** Production reads the flag. Checked before `build`. */
  readonly flagOn: () => boolean;
  /** Builds the run's deps, or null when they cannot be built (no item table yet, no store). Only called when enabled. */
  readonly build: () => DriftRunDeps | null;
  readonly log: (line: string) => void;
}

export function defaultGbpDriftRouteDeps(): GbpDriftRouteDeps {
  return {
    env: process.env,
    backend: () => selectDataBackend(),
    flagOn: () => gbpAnyOn(),
    // Live wiring (`drift-wiring.ts`). Only reached with the flag on (`runGbpDrift` checks it first).
    // Null without the Postgres store, the item table's adapter (0075) or Google credentials.
    build: buildGbpDriftDeps,
    log: (line) => console.error(line),
  };
}

export async function runGbpDrift(deps: GbpDriftRouteDeps): Promise<GbpDriftOutcome> {
  if (!deps.flagOn()) return { status: "disabled" };
  if (deps.backend() !== "postgres") return { status: "files_backend" };
  const built = deps.build();
  if (!built) return { status: "no_deps" };
  return runDriftCheck(built);
}

export async function handleGbpDriftCron(authorization: string | null, deps: GbpDriftRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  try {
    const outcome = await runGbpDrift(deps);
    // With GBP on and no key for `seen`, the check cannot run: a 500 so ops hears.
    if (outcome.status === "no_key") return Response.json(outcome, { status: 500, headers: NO_STORE });
    if (outcome.status !== "ran") return Response.json(outcome, { status: 200, headers: NO_STORE });
    // A run with failed or unread tenants is a 500 so withCronAlert reaches ops.
    const status = outcome.failed > 0 || outcome.unread.length > 0 ? 500 : 200;
    return Response.json({ ...outcome, unread: outcome.unread.length }, { status, headers: NO_STORE });
  } catch (err) {
    deps.log(`[cron] gbp drift run failed: ${thrownKind(err)}`);
    return Response.json({ status: "failed" }, { status: 500, headers: NO_STORE });
  }
}
