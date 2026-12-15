import { loadSubscription } from "@/app/_lib/billing/store";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { periodExtraLocations } from "@/app/_lib/locations/period";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { SMS_USAGE_BILLING_FROM, SMS_USAGE_BILLING_LIVE } from "@/app/_lib/sms/flag";
import { runPeriodCloses, type PeriodCloseRunDeps } from "@/app/_lib/sms/period-close-due";
import { SMS_LIVE_NOW, smsStore } from "@/app/_lib/sms/wiring";
import { stripeSandboxUsageInvoicer } from "@/lib/providers/billing/stripe-usage-items";
import { readPlanChanges } from "@/lib/providers/db/plan-changes";
import { pgHelpersOf } from "@/lib/providers/db/postgres";

/**
 * `GET /api/cron/sms-period-close` (issue #12): the period close. With texting
 * off it answers 200 `disabled` and reads nothing. A client held or failed
 * answers 500, so ops hears of usage that was not counted or billed.
 */

const NO_STORE = { "cache-control": "no-store" };

export interface SmsPeriodCloseRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly live: boolean;
  readonly backend: () => string;
  /** Built only once the request is authorized, texting is on and the backend is durable. */
  readonly run: () => PeriodCloseRunDeps;
  readonly log: (line: string) => void;
}

export function defaultSmsPeriodCloseRouteDeps(): SmsPeriodCloseRouteDeps {
  return {
    env: process.env,
    live: SMS_LIVE_NOW,
    backend: () => selectDataBackend(),
    run: () => ({
      sms: smsStore(),
      calls: callTrackingStore(),
      live: SMS_LIVE_NOW,
      subscription: (slug) => loadSubscription(slug),
      planChanges: async (slug) => {
        const helpers = pgHelpersOf(storeDb());
        if (!helpers) throw new Error("The plan history needs the shared adapter.");
        return readPlanChanges(helpers, slug);
      },
      extraLocations: periodExtraLocations,
      invoicer: SMS_USAGE_BILLING_LIVE ? stripeSandboxUsageInvoicer({ secretKey: process.env.STRIPE_SECRET_KEY }) : null,
      billFrom: SMS_USAGE_BILLING_FROM,
    }),
    log: (line) => console.warn(line),
  };
}

export async function handleSmsPeriodCloseCron(authorization: string | null, deps: SmsPeriodCloseRouteDeps): Promise<Response> {
  if (!cronAuthorized(authorization, deps.env)) {
    return new Response(refusalBody(), {
      status: 404,
      headers: { "content-type": "text/html; charset=utf-8", ...NO_STORE, "x-robots-tag": "noindex, nofollow" },
    });
  }
  const answer = (body: object, status = 200) => Response.json(body, { status, headers: NO_STORE });
  if (!deps.live) return answer({ status: "disabled" });
  if (deps.backend() !== "postgres") return answer({ status: "files_backend" });
  try {
    const run = deps.run();
    const result = await runPeriodCloses(await run.sms.openAccountSlugs(), run);
    const stuck = result.held.length + result.failed.length;
    if (stuck > 0) deps.log(`[cron] sms period close left ${stuck} account(s) to check: ${[...result.held, ...result.failed].join(", ")}`);
    return answer({ status: "ran", added: result.added, held: result.held.length, failed: result.failed.length }, stuck > 0 ? 500 : 200);
  } catch {
    deps.log("[cron] sms period close run failed");
    return answer({ status: "failed" }, 500);
  }
}
