import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeMessaging, twilioSignature } from "@/lib/providers/telephony";
import { fakeLineTypes } from "./line-type";
import { recordingNotifier } from "./notify";
import type { SmsTenant } from "./send";
import type { SmsWebhookDeps } from "./webhook";

/** Shared fixtures for the texting tests. No live Twilio, no email, no Stripe. */

export const ORIGIN = "https://control.example.test";
export const MAIN_SID = `AC${"a".repeat(32)}`;
export const MAIN_TOKEN = "main-auth-token-0123456789";
export const SUB_SID = `AC${"b".repeat(32)}`;
export const SUB_TOKEN = "sub-auth-token-0123456789ab";
export const ENV = { TWILIO_ACCOUNT_SID: MAIN_SID, TWILIO_AUTH_TOKEN: MAIN_TOKEN };
export const BUSINESS = "+16165550100";
export const OWNER = "+16165550134";
export const CUSTOMER = "+16165550177";
export const OTHER = "+16165550188";
/** 3 PM Eastern on a weekday. */
export const DAYTIME = new Date("2026-11-10T20:00:00Z");
/** 11 PM Eastern. */
export const NIGHT = new Date("2026-11-11T04:00:00Z");

export const tenantOf = (slug = "kent-plumbing", over: Partial<SmsTenant["subscription"]> = {}): SmsTenant => ({
  slug,
  subscription: { state: "active", tier: "command", billingAnchorDay: 1, startedAt: "2026-10-01T00:00:00Z", ...over },
  businessName: "Kent Plumbing",
  timeZone: "America/Detroit",
});

/** A Command tenant with a tracking number in its own subaccount, approved, with a text-back saved. */
export async function smsWorld(opts: { approved?: boolean; template?: string | null; now?: Date } = {}) {
  const calls = memoryCallTracking();
  const sms = memorySms();
  const messaging = fakeMessaging();
  const notifier = recordingNotifier();
  const tenant = tenantOf();
  /** Every number is a mobile unless a test says otherwise: set `lineTypes` entries or `deps.lineType`. */
  const lineTypes = fakeLineTypes({ [CUSTOMER]: "mobile", [OTHER]: "mobile" });
  let clock = opts.now ?? DAYTIME;
  const number = await calls.saveNumber(tenant.slug, {
    source: "site",
    e164: BUSINESS,
    providerSid: `PN${"1".repeat(32)}`,
    providerAccount: SUB_SID,
    forwardTo: OWNER,
    at: new Date("2026-11-01T00:00:00Z"),
  });
  await sms.createAccount(tenant.slug, { subaccountSid: SUB_SID, at: new Date("2026-11-01T00:00:00Z") });
  if (opts.approved !== false) await sms.setRegistration(tenant.slug, { status: "approved", at: new Date("2026-11-02T00:00:00Z") });
  const template = opts.template === undefined ? "Hi, this is Kent Plumbing. Sorry we missed you." : opts.template;
  if (template !== null) await sms.setTextBackTemplate(tenant.slug, { template, at: new Date("2026-11-02T00:00:00Z") });
  const deps: SmsWebhookDeps = {
    sms,
    calls,
    messaging,
    notifier,
    lineType: lineTypes,
    live: true,
    now: () => clock,
    origin: ORIGIN,
    env: ENV,
    subaccountToken: (sid) => (sid === SUB_SID ? SUB_TOKEN : null),
    tenant: async (slug) => (slug === tenant.slug ? tenant : null),
  };
  return {
    calls,
    sms,
    messaging,
    notifier,
    lineTypes,
    tenant,
    number,
    deps,
    setNow(d: Date) {
      clock = d;
    },
  };
}

/** A mock Twilio delivery to `/api/telephony/twilio/<event>`, signed the way Twilio signs it. */
export function signedSms(event: string, params: Record<string, string>, opts: { token?: string; account?: string } = {}) {
  const pairs = Object.entries({ AccountSid: opts.account ?? SUB_SID, ...params }) as Array<[string, string]>;
  return { search: "", params: pairs, signature: twilioSignature(opts.token ?? SUB_TOKEN, `${ORIGIN}/api/telephony/twilio/${event}`, pairs) };
}

export const messageSid = (n: number) => `SM${n.toString(16).padStart(32, "0")}`;
