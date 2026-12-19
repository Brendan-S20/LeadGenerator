import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import { smsTeardownDue } from "@/app/_lib/sms/teardown-due";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { TelephonyProvider } from "@/lib/providers/telephony";
import { CALL_TRACKING_LIVE } from "./flag";

/**
 * Issue #11: give back the tracking number of a client canceled past the
 * grace period, when #12's texting teardown will not.
 *
 * `teardownSmsAccount` releases only the numbers that sit in the client's own
 * subaccount, and only for clients that have an open texting account. A
 * number bought in the main account (the buy in `provisionSiteNumber` passes
 * no subaccount yet) or held by a client with no texting account would stay
 * at Twilio and keep billing. This sweep releases exactly those: live numbers
 * whose provider account is the main account. Subaccount numbers are left to
 * #12's teardown, so no number is released by both.
 *
 * Nothing runs while CALL_TRACKING_LIVE is false: no read, no Twilio call.
 * The grace period is the same 30 days as texting (`smsTeardownDue`).
 */

export interface ReleaseDueDeps {
  readonly store: CallTrackingStore;
  readonly telephony: TelephonyProvider;
  /** The main Twilio account SID: only numbers filed under it are released here. */
  readonly mainAccount: string | null;
  readonly subscription: (slug: string) => Promise<Pick<SubscriptionRecord, "state" | "canceledAt">>;
  readonly graceDays: number;
  readonly live?: boolean;
  readonly now?: () => Date;
}

export interface ReleaseDueRun {
  readonly released: string[];
  readonly failed: string[];
}

/** One client failing never stops the rest. A rerun picks up what was left. */
export async function releaseCanceledNumbers(slugs: readonly string[], deps: ReleaseDueDeps): Promise<ReleaseDueRun> {
  const run: ReleaseDueRun = { released: [], failed: [] };
  if (!(deps.live ?? CALL_TRACKING_LIVE)) return run;
  if (!deps.mainAccount) return run;
  const now = (deps.now ?? (() => new Date()))();
  for (const slug of slugs) {
    try {
      const mine = (await deps.store.activeNumbers(slug)).filter((n) => n.providerAccount === deps.mainAccount);
      if (mine.length === 0) continue;
      // Read last, so a resubscribe is seen as late as it can be.
      if (!smsTeardownDue(await deps.subscription(slug), now, deps.graceDays).due) continue;
      for (const n of mine) {
        await deps.telephony.releasePurchased({ sid: n.providerSid, account: n.providerAccount });
        await deps.store.releaseNumber(slug, n.id, now);
        run.released.push(slug);
      }
    } catch {
      run.failed.push(slug);
    }
  }
  return run;
}
