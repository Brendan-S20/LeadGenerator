import { selectDataBackend } from "@/app/_lib/data-backend";
import { cronAuthorized } from "@/app/_lib/ops/unnotified-alert";
import { refusalBody } from "@/app/_lib/preview-gate";
import { runCampaignStatusRefresh } from "@/app/_lib/sms/campaign-status";
import type { RegistrationDeps } from "@/app/_lib/sms/register";
import { SMS_LIVE_NOW, smsStore } from "@/app/_lib/sms/wiring";
import { twilioSmsRegistration } from "@/lib/providers/telephony";

/**
 * `GET /api/cron/sms-campaign-status` (issue #12): records the carriers' answer
 * on each client's campaign, `campaign_pending` to `approved` or `rejected`.
 * It only reads; it never submits or resubmits. With texting off it answers 200
 * `disabled` and reads nothing. A rejection or a failed read answers 500, so
 * ops hears of it (the reason is on the client's /ops page).
 */

const NO_STORE = { "cache-control": "no-store" };

export interface SmsCampaignStatusRouteDeps {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly live: boolean;
  readonly backend: () => string;
  /** Built only once the request is authorized, texting is on and the backend is durable. */
  readonly run: () => Pick<RegistrationDeps, "sms" | "provider" | "live" | "now">;
  readonly log: (line: string) => void;
}

export function defaultSmsCampaignStatusRouteDeps(): SmsCampaignStatusRouteDeps {
  return {
    env: process.env,
    live: SMS_LIVE_NOW,
    backend: () => selectDataBackend(),
    run: () => ({ sms: smsStore(), provider: twilioSmsRegistration(), live: SMS_LIVE_NOW }),
    log: (line) => console.warn(line),
  };
}

export async function handleSmsCampaignStatusCron(authorization: string | null, deps: SmsCampaignStatusRouteDeps): Promise<Response> {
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
    const result = await runCampaignStatusRefresh(await run.sms.openAccountSlugs(), run);
    const stuck = result.rejected.length + result.failed.length;
    if (stuck > 0) deps.log(`[cron] sms campaign status needs attention for ${stuck} account(s): ${[...result.rejected, ...result.failed].join(", ")}`);
    return answer(
      { status: "ran", approved: result.approved.length, pending: result.pending.length, rejected: result.rejected.length, failed: result.failed.length },
      stuck > 0 ? 500 : 200,
    );
  } catch {
    deps.log("[cron] sms campaign status run failed");
    return answer({ status: "failed" }, 500);
  }
}
