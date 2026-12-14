import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { CallTrackingStore } from "@/lib/providers/db/call-tracking";
import type { SmsAccountEventRow, SmsAccountStep, SmsStore } from "@/lib/providers/db/sms";
import type { SmsRegistrationDetails, SmsRegistrationProvider } from "@/lib/providers/telephony";
import { smsAllows } from "./gate";
import { billingPeriod, recordRegistrationFee, type RegistrationFee } from "./usage";

/**
 * Issue #12: registers a client's texting under their subaccount: profile,
 * brand, Messaging Service, campaign, then the number. Every step the provider
 * accepts is recorded in `sms_account_events`, and a rerun skips it. A
 * rejection stops everything: nothing here resubmits (each resubmit costs).
 *
 * Nothing calls this yet: the details come from an /account form that needs
 * approved wording. The Twilio adapter refuses every call, and the new steps
 * need migration 0080. The tax ID goes to the provider only: it is never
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
  | { readonly kind: "refused"; readonly reason: "disabled" | "no_account" | "details" | "number_in_other_account" | "failed" };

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

    const steps = await sms.steps(slug);
    const once = async (step: SmsAccountStep, run: () => Promise<string>): Promise<{ target: string; at: Date }> => {
      const done = steps.filter((s) => s.step === step).at(-1);
      if (done) return { target: done.target, at: new Date(done.at) };
      const target = await run();
      await sms.logStep(slug, { step, target, at: now });
      return { target, at: now };
    };
    // Keyed by the period the submit happened in, so a rerun never records the fee twice.
    const fee = (name: RegistrationFee, at: Date) => recordRegistrationFee(slug, { fee: name, period: billingPeriod(subscription, at), at }, sms);

    const profile = await once("profile_created", async () => (await provider.createProfile({ account: sub, details: req.details })).profileSid);
    const brand = await once("brand_submitted", async () => (await provider.createBrand({ account: sub, profileSid: profile.target })).brandSid);
    await fee("brand", brand.at);

    const brandState = await provider.brandStatus({ account: sub, brandSid: brand.target });
    if (brandState.status === "rejected") return reject(slug, brandState.reason, now, sms);
    if (brandState.status === "pending") {
      await sms.setRegistration(slug, { status: "brand_pending", at: now });
      return { kind: "brand_pending" };
    }

    const service = await once("messaging_service_created", async () => (await provider.createMessagingService({ account: sub, friendlyName: `cr-${slug}`.slice(0, 64) })).serviceSid);
    const campaign = await once("campaign_submitted", async () => (await provider.createCampaign({ account: sub, brandSid: brand.target, serviceSid: service.target })).campaignSid);
    await fee("vetting", campaign.at);
    if (account.registrationStatus !== "approved") await sms.setRegistration(slug, { status: "campaign_pending", at: now });

    let numberSid = own?.providerSid;
    if (!numberSid) {
      const bought = await provider.buyNumber({ account: sub, areaCode: req.areaCode });
      await sms.logStep(slug, { step: "number_bought", target: bought.numberSid, at: now });
      await deps.calls.saveNumber(slug, { source: "site", e164: bought.e164, providerSid: bought.numberSid, providerAccount: sub, forwardTo: req.forwardTo, at: now });
      numberSid = bought.numberSid;
    }
    const sid = numberSid;
    await once("number_attached", async () => {
      await provider.attachNumber({ account: sub, serviceSid: service.target, numberSid: sid });
      return sid;
    });
    return { kind: "submitted" };
  } catch {
    // No error detail is kept: it could echo the details sent.
    return { kind: "refused", reason: "failed" };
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
