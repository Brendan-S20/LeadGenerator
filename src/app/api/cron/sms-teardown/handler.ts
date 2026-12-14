import { loadSubscription } from "@/app/_lib/billing/store";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { campaignSidOf } from "@/app/_lib/sms/register";
import { runSmsTeardowns, SMS_TEARDOWN_GRACE_DAYS, type TeardownRunDeps } from "@/app/_lib/sms/teardown-due";
import { SMS_LIVE_NOW, smsStore } from "@/app/_lib/sms/wiring";
import { twilioSmsAccounts } from "@/lib/providers/telephony";

/**
 * `GET /api/cron/sms-teardown` (issue #12): closes the texting account of each
 * client canceled 30 days or more ago. With texting off it answers 200
 * `disabled` and reads nothing. A held or failed client answers 500, so ops
 * hears of an account that is still open and billing.
 */

const NO_STORE = { "cache-control": "no-store" };

export interface SmsTeardownRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly live: boolean;
  readonly backend: () => string;
  /** Built only once the request is authorized, texting is on and the backend is durable. */
  readonly run: () => TeardownRunDeps;
  readonly log: (line: string) => void;
}

export function defaultSmsTeardownRouteDeps(): SmsTeardownRouteDeps {
  return {
    env: process.env,
    live: SMS_LIVE_NOW,
    backend: () => selectDataBackend(),
    run: () => ({
      sms: smsStore(),
      calls: callTrackingStore(),
      accounts: twilioSmsAccounts(),
      live: SMS_LIVE_NOW,
      subscription: (slug) => loadSubscription(slug),
      // The campaign SID the registration recorded; unknown still holds the account.
      campaignOf: (slug) => campaignSidOf(smsStore(), slug),
      graceDays: SMS_TEARDOWN_GRACE_DAYS,
    }),
    log: (line) => console.warn(line),
  };
}

export async function handleSmsTeardownCron(authorization: string | null, deps: SmsTeardownRouteDeps): Promise<Response> {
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
    const result = await runSmsTeardowns(await run.sms.openAccountSlugs(), run);
    const stuck = result.held.length + result.failed.length;
    if (stuck > 0) deps.log(`[cron] sms teardown left ${stuck} account(s) open: ${[...result.held, ...result.failed].join(", ")}`);
    return answer({ status: "ran", closed: result.closed.length, held: result.held.length, failed: result.failed.length }, stuck > 0 ? 500 : 200);
  } catch {
    deps.log("[cron] sms teardown run failed");
    return answer({ status: "failed" }, 500);
  }
}
