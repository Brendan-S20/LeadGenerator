import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsStore } from "@/lib/providers/db/sms";
import { smsAllows } from "./gate";
import { senderReadiness, type ReadinessGap } from "./readiness";
import { SMS_LIVE_NOW, smsStore } from "./wiring";

/**
 * Issue #12 (12-A) at go-live: once a site is published, say what the client's
 * text-back sender is still missing. It reports, it never refuses a publish:
 * carrier registration needs the public site, so a new client is not ready yet
 * by design, and `textBackReadiness` already keeps every text-back back.
 *
 * With the SMS flags off, or on a plan without texting, no store is read and
 * nothing is logged. The log line names the tenant and the missing piece.
 *
 * The publish waits on this, so the store reads get a time budget: past it the
 * gap is reported `unknown` and the publish goes on. The slow read is left to
 * finish on its own and its answer is dropped.
 */
export const GO_LIVE_TEXTING_BUDGET_MS = 2_000;

export interface GoLiveTextingDeps {
  readonly live?: boolean;
  readonly sms?: () => Pick<SmsStore, "account">;
  readonly calls?: () => Pick<CallTrackingStore, "activeNumber">;
  readonly budgetMs?: number;
}

export async function reportGoLiveTexting(
  slug: string,
  subscription: Pick<SubscriptionRecord, "state" | "tier">,
  deps: GoLiveTextingDeps = {},
): Promise<ReadinessGap | null> {
  const live = deps.live ?? SMS_LIVE_NOW;
  if (!smsAllows(subscription, live)) return null;
  let missing: ReadinessGap;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const read = senderReadiness(
      { slug, subscription: subscription as SubscriptionRecord },
      { sms: (deps.sms ?? smsStore)(), calls: (deps.calls ?? callTrackingStore)(), live },
    );
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("texting readiness timed out")), deps.budgetMs ?? GO_LIVE_TEXTING_BUDGET_MS);
    });
    const state = await Promise.race([read, late]);
    if (state.ready) return null;
    missing = state.missing;
  } catch {
    missing = "unknown";
  } finally {
    clearTimeout(timer);
  }
  console.warn(JSON.stringify({ event: "sms.go_live.not_ready", tenantSlug: slug, missing }));
  return missing;
}
