import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { postgresReviewMessageIds, PURGE_OP, REVIEW_MESSAGE_ID_RETENTION_DAYS, type ReviewMessageIds } from "@/app/_lib/review-requests/message-ids";
import { isDbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * `GET /api/cron/review-message-purge` (issue #65). Scheduled once a day in
 * `vercel.json` (05:25 UTC). Without migration 0087 (applied in production, checked 2026-12-24) it answers
 * `no_table` and deletes nothing.
 *
 * Deletes review email Message-ID records (0087) older than
 * REVIEW_MESSAGE_ID_RETENTION_DAYS (90). A bounce arrives within days of a
 * send, so the mapping from Message-ID to address has no use after that. The
 * body is counts only: `{ status: "ran", purged, retentionDays }`, never an
 * id or an address.
 *
 * Bearer secret first (CRON_SECRET unset refuses everything with the shared
 * 404). Files mode is a 200 that does nothing. Table 0087 missing is a 200
 * `no_table`, not a 500, so an unapplied migration cannot flood ops with error
 * mail. Any other error is a 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;
const DAY_MS = 86_400_000;

export interface ReviewMessagePurgeDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly backend: () => string;
  /** Null when no Postgres handle exists. */
  readonly messages: () => ReviewMessageIds | null;
  readonly retentionDays: number;
  readonly now: () => Date;
  readonly log: (line: string) => void;
}

export function defaultReviewMessagePurgeDeps(): ReviewMessagePurgeDeps {
  return {
    env: process.env,
    backend: () => selectDataBackend(),
    messages: () => {
      const h = pgHelpersOf(storeDb());
      return h ? postgresReviewMessageIds(h) : null;
    },
    retentionDays: REVIEW_MESSAGE_ID_RETENTION_DAYS,
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

/** PostgREST PGRST205 (not in the schema cache) or Postgres 42P01 (undefined table), on this cron's own op only. */
export function isMissingTable(err: unknown): boolean {
  return isDbError(err) && err.op === PURGE_OP && (err.code === "PGRST205" || err.code === "42P01");
}

export async function handleReviewMessagePurgeCron(authorization: string | null, deps: ReviewMessagePurgeDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const answer = (body: object, status = 200) => Response.json(body, { status, headers: NO_STORE });
  if (deps.backend() !== "postgres") return answer({ status: "files_backend" });
  try {
    const messages = deps.messages();
    if (messages === null) return answer({ status: "no_store" });
    const purged = await messages.purgeBefore(new Date(deps.now().getTime() - deps.retentionDays * DAY_MS));
    return answer({ status: "ran", purged, retentionDays: deps.retentionDays });
  } catch (err) {
    if (isMissingTable(err)) return answer({ status: "no_table" });
    deps.log("[cron] review message purge failed");
    return answer({ status: "failed" }, 500);
  }
}
