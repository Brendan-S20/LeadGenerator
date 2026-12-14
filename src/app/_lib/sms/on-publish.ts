import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { twilioSmsAccounts } from "@/lib/providers/telephony";
import { ensureSmsAccount, type AccountDeps, type EnsureOutcome } from "./account";
import { smsAllows } from "./gate";
import { reportGoLiveTexting, GO_LIVE_TEXTING_BUDGET_MS } from "./go-live";
import { SMS_LIVE_NOW, smsStore } from "./wiring";

/**
 * Issue #12: what publishing a site does for texting. On a Growth or Command
 * plan the client's texting account is created once (`ensureSmsAccount` keeps
 * the one a tenant already has), then `reportGoLiveTexting` logs what is still
 * missing. With the SMS flags off nothing is read or asked. The Twilio account
 * adapter refuses every call in this build, so even with the flags on this
 * creates nothing until a real adapter is wired.
 *
 * The publish waits on this, so account creation gets a time budget, and
 * neither a failure nor a timeout changes the publish.
 */
export interface OnPublishTextingDeps {
  readonly live?: boolean;
  /** Omitted, the app's stores and the Twilio account adapter. */
  readonly account?: () => AccountDeps;
  readonly report?: typeof reportGoLiveTexting;
  readonly budgetMs?: number;
}

export async function textingOnPublish(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  deps: OnPublishTextingDeps = {},
): Promise<EnsureOutcome["kind"] | "skipped"> {
  const live = deps.live ?? SMS_LIVE_NOW;
  if (!smsAllows(subscription, live)) return "skipped";
  let outcome: EnsureOutcome["kind"] = "refused";
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const account = deps.account?.() ?? { sms: smsStore(), calls: callTrackingStore(), accounts: twilioSmsAccounts(), live };
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("texting account timed out")), deps.budgetMs ?? GO_LIVE_TEXTING_BUDGET_MS);
    });
    outcome = (await Promise.race([ensureSmsAccount(slug, account), late])).kind;
  } catch {
    outcome = "refused";
  } finally {
    clearTimeout(timer);
  }
  if (outcome === "refused") console.warn(JSON.stringify({ event: "sms.publish.account_not_created", tenantSlug: slug }));
  await (deps.report ?? reportGoLiveTexting)(slug, subscription).catch(() => undefined);
  return outcome;
}
