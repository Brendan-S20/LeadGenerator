import { loadSubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { releaseCanceledNumbers, type ReleaseDueRun } from "@/app/_lib/call-tracking/release-due";
import { DUE_SLUGS_OP, mainAccountSlugs } from "@/app/_lib/call-tracking/release-due-postgres";
import { callTrackingStore, telephony } from "@/app/_lib/call-tracking/wiring";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { SMS_TEARDOWN_GRACE_DAYS, smsTeardownDue } from "@/app/_lib/sms/teardown-due";
import { isDbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * `GET /api/cron/call-number-release` (issue #11). NOT in `vercel.json`: it is
 * scheduled only after migration 0049 is approved and applied.
 *
 * Gives back the tracking number of a client canceled 30 days or more ago,
 * for numbers in the main Twilio account that #12's teardown does not cover
 * (`releaseCanceledNumbers`). While CALL_TRACKING_LIVE is false it only
 * counts: it reads which clients hold a main-account number and which of them
 * are past the grace period, then answers
 * `{ status: "ran", live: false, candidates, due, released: 0, failed }`. No
 * Twilio call, no number released. A body is counts only, never a slug or a
 * number.
 *
 * Bearer secret first (CRON_SECRET unset refuses everything with the shared
 * 404). Files mode is a 200 that does nothing, and so is a missing
 * TWILIO_ACCOUNT_SID (`no_main_account`). Table 0049 missing is a 200
 * `no_table`, not a 500, so an unapplied migration cannot flood ops with
 * error mail (the owner-notices precedent). Any other error, and any client
 * that fails, is a 500.
 */

const NO_STORE = { "cache-control": "no-store, private" } as const;

type Sub = Pick<SubscriptionRecord, "state" | "canceledAt">;

export interface CallNumberReleaseRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly live: boolean;
  readonly backend: () => string;
  /** Slugs holding a live number in the main account. Null when no Postgres handle exists. */
  readonly slugs: (mainAccount: string) => Promise<string[] | null>;
  readonly subscription: (slug: string) => Promise<Sub>;
  /** Used only when `live`: the real release. */
  readonly release: (slugs: readonly string[], mainAccount: string) => Promise<ReleaseDueRun>;
  readonly graceDays: number;
  readonly now: () => Date;
  readonly log: (line: string) => void;
}

export function defaultCallNumberReleaseRouteDeps(): CallNumberReleaseRouteDeps {
  return {
    env: process.env,
    live: CALL_TRACKING_LIVE,
    backend: () => selectDataBackend(),
    slugs: async (mainAccount) => {
      const h = pgHelpersOf(storeDb());
      return h ? mainAccountSlugs(h, mainAccount) : null;
    },
    subscription: (slug) => loadSubscription(slug),
    release: (slugs, mainAccount) =>
      releaseCanceledNumbers(slugs, { store: callTrackingStore(), telephony: telephony(), mainAccount, subscription: (s) => loadSubscription(s), graceDays: SMS_TEARDOWN_GRACE_DAYS, live: CALL_TRACKING_LIVE }),
    graceDays: SMS_TEARDOWN_GRACE_DAYS,
    now: () => new Date(),
    log: (line) => console.warn(line),
  };
}

/** PostgREST PGRST205 (not in the schema cache) or Postgres 42P01 (undefined table), on this cron's read only. */
export function isMissingTable(err: unknown): boolean {
  return isDbError(err) && err.op === DUE_SLUGS_OP && (err.code === "PGRST205" || err.code === "42P01");
}

export async function handleCallNumberReleaseCron(authorization: string | null, deps: CallNumberReleaseRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const answer = (body: object, status = 200) => Response.json(body, { status, headers: NO_STORE });
  if (deps.backend() !== "postgres") return answer({ status: "files_backend" });
  const main = deps.env.TWILIO_ACCOUNT_SID;
  if (!main) return answer({ status: "no_main_account" });
  try {
    const slugs = await deps.slugs(main);
    if (slugs === null) return answer({ status: "no_store" });
    if (deps.live) {
      const run = await deps.release(slugs, main);
      const failed = run.failed.length;
      if (failed > 0) deps.log(`[cron] call number release failed for ${failed} client(s)`);
      return answer({ status: "ran", live: true, candidates: slugs.length, released: run.released.length, failed }, failed > 0 ? 500 : 200);
    }
    let due = 0;
    let failed = 0;
    for (const slug of slugs) {
      try {
        if (smsTeardownDue(await deps.subscription(slug), deps.now(), deps.graceDays).due) due += 1;
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) deps.log(`[cron] call number release could not read ${failed} subscription(s)`);
    return answer({ status: "ran", live: false, candidates: slugs.length, due, released: 0, failed }, failed > 0 ? 500 : 200);
  } catch (err) {
    if (isMissingTable(err)) return answer({ status: "no_table" });
    deps.log("[cron] call number release run failed");
    return answer({ status: "failed" }, 500);
  }
}
