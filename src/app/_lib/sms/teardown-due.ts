import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { SmsRegistrationStatus } from "@/lib/providers/db/sms";
import { teardownSmsAccount, type AccountDeps } from "./account";

/**
 * Issue #12: which canceled clients' texting accounts are due to close, and
 * the run that closes them with `teardownSmsAccount`. The daily cron
 * `/api/cron/sms-teardown` calls it; it does nothing while texting is off,
 * and the Twilio adapter refuses every call.
 *
 * The grace period is 30 days (Brendan, Dec 13 2026, 11:30 AM Eastern, via
 * SIC): a canceled client's texting account stays open 30 days, then closes.
 * The caller passes `SMS_TEARDOWN_GRACE_DAYS`; a value that is not a whole
 * number of days, one or more, closes nothing. The tenants to look at are
 * passed in too.
 */

/** Days a canceled client's texting account stays open before it closes. */
export const SMS_TEARDOWN_GRACE_DAYS = 30;

export type TeardownNotDue = "not_canceled" | "no_cancel_date" | "in_grace" | "bad_grace";

export type TeardownDue = { readonly due: true } | { readonly due: false; readonly reason: TeardownNotDue };

type CancelState = Pick<SubscriptionRecord, "state" | "canceledAt">;

/** Due once a canceled plan's cancel date is `graceDays` whole days old. A resubscribe clears the date. */
export function smsTeardownDue(sub: CancelState, now: Date, graceDays: number): TeardownDue {
  if (!Number.isInteger(graceDays) || graceDays < 1) return { due: false, reason: "bad_grace" };
  if (sub.state !== "canceled") return { due: false, reason: "not_canceled" };
  const canceled = sub.canceledAt === null ? NaN : Date.parse(sub.canceledAt);
  if (Number.isNaN(canceled)) return { due: false, reason: "no_cancel_date" };
  return now.getTime() - canceled >= graceDays * 86_400_000 ? { due: true } : { due: false, reason: "in_grace" };
}

/** A registration at one of these has a campaign at the carrier, with a monthly fee. */
const HAS_CAMPAIGN: ReadonlySet<SmsRegistrationStatus> = new Set(["campaign_pending", "approved"]);

export interface TeardownRunDeps extends AccountDeps {
  readonly subscription: (slug: string) => Promise<CancelState>;
  /** The client's campaign SID, or null when none is known. Recorded as the `campaign_submitted` step. */
  readonly campaignOf: (slug: string) => Promise<string | null>;
  readonly graceDays: number;
}

export interface TeardownRun {
  readonly closed: string[];
  /** Due, but the campaign SID is unknown: closing the account would leave the campaign behind. */
  readonly held: string[];
  readonly failed: string[];
}

/** One tenant failing never stops the rest. A rerun picks up whatever was left. */
export async function runSmsTeardowns(slugs: readonly string[], deps: TeardownRunDeps): Promise<TeardownRun> {
  const run: TeardownRun = { closed: [], held: [], failed: [] };
  if (!deps.live) return run;
  const now = (deps.now ?? (() => new Date()))();
  for (const slug of slugs) {
    try {
      const account = await deps.sms.account(slug);
      if (!account || account.closedAt !== null) continue;
      const campaignSid = await deps.campaignOf(slug);
      // Read last, so a resubscribe is seen as late as it can be.
      if (!smsTeardownDue(await deps.subscription(slug), now, deps.graceDays).due) continue;
      if (campaignSid === null && HAS_CAMPAIGN.has(account.registrationStatus)) {
        run.held.push(slug);
        continue;
      }
      const outcome = await teardownSmsAccount(slug, campaignSid, deps);
      if (outcome.kind === "closed") run.closed.push(slug);
      else if (outcome.kind === "refused") run.failed.push(slug);
    } catch {
      run.failed.push(slug);
    }
  }
  return run;
}
