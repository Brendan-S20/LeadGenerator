import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { PreviewPurgeUnavailableError, runPreviewPurge, type PurgeReport } from "@/app/_lib/sites/purge";

/**
 * `GET /api/cron/purge`, the INV-10 purge of unclaimed previews, DRY RUN
 * ONLY. ADR-0014 condition 2, sprint 2026-09-28-jj.
 *
 * This route never deletes. It calls `runPreviewPurge` with no `execute`, so
 * the database function runs with `p_execute => false` (or the files backend
 * lists without touching), and answers with counts: how many previews are
 * past their window and would go, how many the guard holds back. Deletion is
 * irreversible, so turning it on is a separate reviewed act (the operator's
 * `--execute` command or a scheduled execute), never a side effect of a
 * deploy. It is NOT in `vercel.json`: in postgres mode it answers 503
 * `unavailable` until the db provider carries `Db.previewPurge`, and a daily
 * 503 is noise, not a signal.
 *
 * Same posture as `/api/cron/unnotified`: the bearer secret is checked first,
 * CRON_SECRET unset refuses everything with the shared 404, and the body is
 * counts and a status word, never a slug, an id or an address.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

function refused(): Response {
  return new Response(refusalBody(), {
    status: 404,
    headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
  });
}

export interface PurgeRouteDeps {
  env: Readonly<Record<string, string | undefined>>;
  run: () => Promise<PurgeReport>;
}

export function defaultPurgeRouteDeps(): PurgeRouteDeps {
  // No options: a dry run, by the entry point's own default.
  return { env: process.env, run: () => runPreviewPurge() };
}

export async function handlePurgeCron(authorization: string | null, deps: PurgeRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) return refused();
  try {
    const report = await deps.run();
    if (report.mode !== "dry_run") {
      // Unreachable by construction; refuse to report a deletion as a check.
      return Response.json({ status: "refused" }, { status: 500, headers: NO_STORE });
    }
    const { would_purge, skipped, failed } = report.counts;
    return Response.json({ status: "dry_run", wouldPurge: would_purge, skipped, failed }, { status: 200, headers: NO_STORE });
  } catch (error) {
    if (error instanceof PreviewPurgeUnavailableError) {
      return Response.json({ status: "unavailable" }, { status: 503, headers: NO_STORE });
    }
    return Response.json({ status: "check_failed" }, { status: 500, headers: NO_STORE });
  }
}
