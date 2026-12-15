import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { checkPlanHistory, PLAN_CHECK_LIVE, planCheckFindings, type PlanCheckDeps } from "@/app/_lib/billing/plan-check";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { readPlanChanges } from "@/lib/providers/db/plan-changes";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * `GET /api/cron/plan-check` (issue #62): reads, never writes. With the check
 * off it answers 200 `disabled` and reads nothing. Anything found, or a check
 * that could not run, answers 500 so ops hears of it through withCronAlert.
 * The body is a status word and counts. Slugs go to the server log only.
 */

const NO_STORE = { "cache-control": "no-store" };

export interface PlanCheckRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly live: boolean;
  readonly backend: () => string;
  /** Built only once the request is authorized and the check is on. */
  readonly run: () => PlanCheckDeps;
  readonly log: (line: string) => void;
}

export function defaultPlanCheckRouteDeps(): PlanCheckRouteDeps {
  return {
    env: process.env,
    live: PLAN_CHECK_LIVE,
    backend: () => selectDataBackend(),
    run: () => ({
      now: new Date(),
      subscriptions: async () => (await storeDb().subscriptions.listForOps()).map((r) => ({ slug: r.slug, state: r.state, tier: r.tier, processedEventKeys: r.processedEventKeys, updatedAt: r.updatedAt })),
      planChanges: async (slug) => {
        const helpers = pgHelpersOf(storeDb());
        if (!helpers) throw new Error("The plan history needs the shared adapter.");
        return readPlanChanges(helpers, slug);
      },
    }),
    log: (line) => console.warn(line),
  };
}

export async function handlePlanCheckCron(authorization: string | null, deps: PlanCheckRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const answer = (body: object, status = 200) => Response.json(body, { status, headers: NO_STORE });
  if (!deps.live) return answer({ status: "disabled" });
  try {
    // The plan history only exists on the shared database: anywhere else the check cannot run, which is a failure, not a clear.
    if (deps.backend() !== "postgres") throw new Error("not postgres");
    const r = await checkPlanHistory(deps.run());
    const found = planCheckFindings(r);
    if (found > 0) {
      const slugs = (label: string, list: readonly string[]) => (list.length > 0 ? ` ${label}: ${list.join(", ")}.` : "");
      deps.log(`[cron] plan check found ${found} subscription(s) to look at.${slugs("owed", r.owed)}${slugs("tier differs", r.mismatched)}${slugs("no row", r.noRow)}${slugs("unreadable", r.unreadable)}`);
    }
    return answer(
      { status: found > 0 ? "found" : "ok", checked: r.checked, owed: r.owed.length, mismatched: r.mismatched.length, no_row: r.noRow.length, unreadable: r.unreadable.length },
      found > 0 ? 500 : 200,
    );
  } catch {
    deps.log("[cron] plan check failed");
    return answer({ status: "failed" }, 500);
  }
}
