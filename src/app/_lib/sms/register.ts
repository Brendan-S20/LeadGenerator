import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsAccountEventRow, SmsAccountStep, SmsStore } from "@/lib/providers/db/sms";
import type { SmsRegistrationDetails, SmsRegistrationProvider } from "@/lib/providers/telephony";
import { smsAllows } from "./gate";
import { provision, ProvisionBusy, provisionKey, type Provision } from "./provision";
import { billingPeriod, recordRegistrationFee, type RegistrationFee } from "./usage";

/**
 * Issue #12: registers a client's texting under their subaccount: profile,
 * brand, Messaging Service, campaign, then the number. Every step the provider
 * accepts is recorded in `sms_account_events`, and a rerun skips it. Each create
 * goes through `provision`, so a failed save or a second run at once does not
 * make a second one. A rejection stops everything: nothing here resubmits (each resubmit costs).
 *
 * Nothing calls this yet: the details come from an /account form that needs
 * approved wording. The Twilio adapter refuses every call, and the new steps
 * need migrations 0080 and 0082. The tax ID goes to the provider only: it is never
 * stored or logged here.
 */

export interface RegistrationDeps {
  readonly sms: SmsStore;
  readonly calls: Pick<CallTrackingStore, "activeNumbers" | "saveNumber">;
  readonly provider: SmsRegistrationProvider;
  readonly live: boolean;
  readonly now?: () => Date;
}

export interface RegistrationRequest {
  readonly slug: string;
  readonly subscription: Pick<SubscriptionRecord, "state" | "tier" | "billingAnchorDay" | "startedAt">;
  readonly details: SmsRegistrationDetails;
  /** Where the number forwards calls, and the area code to buy in. Used only when a number must be bought. */
  readonly forwardTo: string;
  readonly areaCode: string;
}

export type RegistrationOutcome =
  | { readonly kind: "submitted" }
  | { readonly kind: "brand_pending" }
  | { readonly kind: "rejected"; readonly reason: string }
  | { readonly kind: "refused"; readonly reason: "disabled" | "no_account" | "details" | "number_in_other_account" | "busy" | "failed" };

export function detailsComplete(d: SmsRegistrationDetails): boolean {
  const filled = [d.legalName, d.street, d.city, d.region, d.postalCode, d.contactName].every((v) => v.trim().length > 0 && v.length <= 200);
  return filled && /^\d{2}-?\d{7}$/.test(d.taxId) && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.businessEmail);
}

/** The newest recorded target of a step, or null. The teardown reads the campaign SID through this. */
export function stepTarget(steps: readonly SmsAccountEventRow[], step: SmsAccountStep): string | null {
  return steps.filter((s) => s.step === step).sort((a, b) => a.at.localeCompare(b.at)).at(-1)?.target ?? null;
}

export async function campaignSidOf(sms: Pick<SmsStore, "steps">, slug: string): Promise<string | null> {
  return stepTarget(await sms.steps(slug), "campaign_submitted");
}

export async function registerSmsSender(req: RegistrationRequest, deps: RegistrationDeps): Promise<RegistrationOutcome> {
  const { slug, subscription } = req;
  if (!deps.live || !smsAllows(subscription, deps.live)) return { kind: "refused", reason: "disabled" };
  if (!detailsComplete(req.details)) return { kind: "refused", reason: "details" };
  const now = (deps.now ?? (() => new Date()))();
  const { sms, provider } = deps;
  try {
    const account = await sms.account(slug);
    if (!account || account.closedAt !== null || account.subaccountSid === null) return { kind: "refused", reason: "no_account" };
    if (account.registrationStatus === "rejected") return { kind: "rejected", reason: account.rejectionReason ?? "" };
    const sub = account.subaccountSid;
    // Checked before anything is submitted: a number outside the subaccount cannot join its service.
    const numbers = await deps.calls.activeNumbers(slug);
    const own = numbers.find((n) => n.providerAccount === sub);
    if (!own && numbers.some((n) => n.source === "site")) return { kind: "refused", reason: "number_in_other_account" };

    const keyed = { account: sub, key: provisionKey(slug) };
    const make = <T>(p: Omit<Provision<T>, "sms" | "slug" | "now">) => provision({ sms, slug, now, ...p });
    // Keyed by the period the submit happened in, so a rerun never records the fee twice.
    const fee = (name: RegistrationFee, at: Date) => recordRegistrationFee(slug, { fee: name, period: billingPeriod(subscription, at), at }, sms);

    const profile = await make({
      requested: "profile_requested",
      done: "profile_created",
      find: () => provider.findProfile(keyed),
      create: () => provider.createProfile({ ...keyed, details: req.details }),
      id: (made) => made.profileSid,
    });
    const brand = await make({
      requested: "brand_requested",
      done: "brand_submitted",
      find: () => provider.findBrand(keyed),
      create: () => provider.createBrand({ ...keyed, profileSid: profile.target }),
      id: (made) => made.brandSid,
    });
    await fee("brand", brand.at);

    const brandState = await provider.brandStatus({ account: sub, brandSid: brand.target });
    if (brandState.status === "rejected") return reject(slug, brandState.reason, now, sms);
    if (brandState.status === "pending") {
      await sms.setRegistration(slug, { status: "brand_pending", at: now });
      return { kind: "brand_pending" };
    }

    const service = await make({
      requested: "messaging_service_requested",
      done: "messaging_service_created",
      find: () => provider.findMessagingService(keyed),
      create: () => provider.createMessagingService(keyed),
      id: (made) => made.serviceSid,
    });
    const campaign = await make({
      requested: "campaign_requested",
      done: "campaign_submitted",
      find: () => provider.findCampaign(keyed),
      create: () => provider.createCampaign({ ...keyed, brandSid: brand.target, serviceSid: service.target }),
      id: (made) => made.campaignSid,
    });
    await fee("vetting", campaign.at);
    if (account.registrationStatus !== "approved") await sms.setRegistration(slug, { status: "campaign_pending", at: now });

    let numberSid = own?.providerSid;
    if (!numberSid) {
      const bought = await make({
        requested: "number_requested",
        done: "number_bought",
        find: () => provider.findNumber(keyed),
        create: () => provider.buyNumber({ ...keyed, areaCode: req.areaCode }),
        id: (made) => made.numberSid,
        refetch: true,
      });
      const { e164, numberSid: sid } = bought.made!;
      try {
        await deps.calls.saveNumber(slug, { source: "site", e164, providerSid: sid, providerAccount: sub, forwardTo: req.forwardTo, at: now });
      } catch (error) {
        // Another run saved it first.
        if (!(await deps.calls.activeNumbers(slug)).some((n) => n.providerSid === sid)) throw error;
      }
      numberSid = sid;
    }
    const sid = numberSid;
    if (!(await sms.steps(slug)).some((s) => s.step === "number_attached")) {
      await attachOnce(provider, { account: sub, serviceSid: service.target, numberSid: sid });
      await sms.logStep(slug, { step: "number_attached", target: sid, at: now });
    }
    return { kind: "submitted" };
  } catch (error) {
    // No error detail is kept: it could echo the details sent.
    return { kind: "refused", reason: error instanceof ProvisionBusy ? "busy" : "failed" };
  }
}

/**
 * Attaches the number unless the service already holds it, so a rerun after a
 * failed log does not attach again. No claim: attaching creates and costs
 * nothing. An attach that throws is read back, because another run may have won
 * or the request may have landed anyway.
 */
async function attachOnce(provider: SmsRegistrationProvider, args: Parameters<SmsRegistrationProvider["attachNumber"]>[0]): Promise<void> {
  if (await provider.numberAttached(args)) return;
  try {
    await provider.attachNumber(args);
  } catch (error) {
    if (!(await provider.numberAttached(args))) throw error;
  }
}

/**
 * Records a rejection with the carrier's reason. The fault starts as `ours`, so
 * nothing reaches the customer's bill until /ops says their details were wrong.
 */
async function reject(slug: string, reason: string | undefined, at: Date, sms: SmsStore): Promise<RegistrationOutcome> {
  const text = (reason ?? "").replace(/[\0\r\n]+/g, " ").trim().slice(0, 500) || "No reason given by the carrier.";
  await sms.setRegistration(slug, { status: "rejected", reason: text, fault: "ours", at });
  return { kind: "rejected", reason: text };
}

/** Reads the campaign's review and records approved or rejected. It submits nothing. */
export async function refreshCampaignStatus(slug: string, deps: Pick<RegistrationDeps, "sms" | "provider" | "live" | "now">): Promise<"approved" | "pending" | "rejected" | "nothing"> {
  if (!deps.live) return "nothing";
  const account = await deps.sms.account(slug);
  if (!account || account.closedAt !== null || account.subaccountSid === null || account.registrationStatus !== "campaign_pending") return "nothing";
  const campaignSid = await campaignSidOf(deps.sms, slug);
  if (!campaignSid) return "nothing";
  const now = (deps.now ?? (() => new Date()))();
  const state = await deps.provider.campaignStatus({ account: account.subaccountSid, campaignSid });
  if (state.status === "rejected") await reject(slug, state.reason, now, deps.sms);
  if (state.status === "approved") await deps.sms.setRegistration(slug, { status: "approved", at: now });
  return state.status;
}
