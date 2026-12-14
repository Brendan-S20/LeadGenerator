import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsAccountRow, SmsStore } from "@/lib/providers/db/sms";
import type { SmsAccountProvider } from "@/lib/providers/telephony";
import { provision, ProvisionBusy, provisionKey } from "./provision";

/**
 * Issue #12: the client's Twilio subaccount, created when the site is
 * published and closed after cancel. Both run only through the
 * `SmsAccountProvider` adapter, whose Twilio implementation refuses every
 * call in this build. Publish calls `ensureSmsAccount` (`on-publish.ts`) and the
 * teardown cron calls `teardownSmsAccount`, both off while texting is off. One
 * subaccount per tenant, created once, and a teardown that releases the
 * number, stops the campaign and closes the account while keeping consent
 * events and messages.
 *
 * Each step is recorded in `sms_account_events` as soon as the provider
 * accepts it, and a retry skips what is recorded (#682). Issue #12 asks for the
 * teardown steps in `action_log`, which needs a consent grant
 * (consent_grant_id is NOT NULL): the owner's texting registration consent,
 * collected with the registration details, which this build does not
 * collect. Moving the steps to action_log against that grant is a follow-up.
 */

export interface AccountDeps {
  readonly sms: SmsStore;
  readonly calls: CallTrackingStore;
  readonly accounts: SmsAccountProvider;
  readonly live: boolean;
  readonly now?: () => Date;
}

export type EnsureOutcome =
  | { readonly kind: "created"; readonly account: SmsAccountRow }
  | { readonly kind: "exists"; readonly account: SmsAccountRow }
  | { readonly kind: "refused"; readonly reason: "disabled" | "closed" | "busy" | "failed" };

/** On publish. Idempotent: a tenant that has an account keeps it, and no second subaccount is made. */
export async function ensureSmsAccount(slug: string, deps: AccountDeps): Promise<EnsureOutcome> {
  if (!deps.live) return { kind: "refused", reason: "disabled" };
  const now = (deps.now ?? (() => new Date()))();
  try {
    const existing = await deps.sms.account(slug);
    if (existing) return existing.closedAt === null ? { kind: "exists", account: existing } : { kind: "refused", reason: "closed" };
    // The friendly name is the tenant's slug, never a person's name or number. It is also the idempotency key.
    const friendlyName = provisionKey(slug);
    const { target } = await provision({
      sms: deps.sms,
      slug,
      now,
      requested: "subaccount_requested",
      done: "subaccount_created",
      find: () => deps.accounts.findSubaccount({ friendlyName }),
      create: () => deps.accounts.createSubaccount({ friendlyName }),
      id: (made) => made.accountSid,
    });
    try {
      return { kind: "created", account: await deps.sms.createAccount(slug, { subaccountSid: target, at: now }) };
    } catch (error) {
      // Another run saved the same subaccount first.
      const saved = await deps.sms.account(slug);
      if (saved && saved.closedAt === null) return { kind: "exists", account: saved };
      throw error;
    }
  } catch (error) {
    return { kind: "refused", reason: error instanceof ProvisionBusy ? "busy" : "failed" };
  }
}

export type TeardownOutcome =
  | { readonly kind: "closed"; readonly steps: readonly string[] }
  | { readonly kind: "nothing" }
  | { readonly kind: "refused"; readonly reason: "disabled" | "failed"; readonly steps: readonly string[] };

/**
 * After cancel and #11's grace period: release every live number in the
 * subaccount, deactivate the campaign, close the subaccount. A step that
 * fails stops the teardown where it is, so a rerun picks up from there
 * (released numbers are skipped). Consent events, messages and the call log
 * are kept.
 */
export async function teardownSmsAccount(slug: string, campaignSid: string | null, deps: AccountDeps): Promise<TeardownOutcome> {
  if (!deps.live) return { kind: "refused", reason: "disabled", steps: [] };
  const now = (deps.now ?? (() => new Date()))();
  const steps: string[] = [];
  try {
    const account = await deps.sms.account(slug);
    if (!account || account.subaccountSid === null || account.closedAt !== null) return { kind: "nothing" };
    const sub = account.subaccountSid;
    // Recorded steps are what the provider already accepted. A retry finishes our side without asking again.
    const done = new Set((await deps.sms.steps(slug)).map((s) => `${s.step}:${s.target}`));
    const closed = done.has(`subaccount_closed:${sub}`);
    for (const n of await deps.calls.activeNumbers(slug)) {
      if (n.providerAccount !== sub) continue;
      if (!closed && !done.has(`number_released:${n.providerSid}`)) {
        await deps.accounts.releaseNumber({ account: sub, numberSid: n.providerSid });
        await deps.sms.logStep(slug, { step: "number_released", target: n.providerSid, at: now });
      }
      await deps.calls.releaseNumber(slug, n.id, now);
      steps.push("number_released");
    }
    if (campaignSid !== null && !closed && !done.has(`campaign_deactivated:${campaignSid}`)) {
      await deps.accounts.deactivateCampaign({ account: sub, campaignSid });
      await deps.sms.logStep(slug, { step: "campaign_deactivated", target: campaignSid, at: now });
      steps.push("campaign_deactivated");
    }
    if (!closed) {
      await deps.accounts.closeSubaccount({ accountSid: sub });
      await deps.sms.logStep(slug, { step: "subaccount_closed", target: sub, at: now });
    }
    await deps.sms.closeAccount(slug, now);
    steps.push("subaccount_closed");
    return { kind: "closed", steps };
  } catch {
    return { kind: "refused", reason: "failed", steps };
  }
}
