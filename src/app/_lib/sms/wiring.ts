import { loadSubscription } from "@/app/_lib/billing/store";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { selectDataBackend } from "@/app/_lib/data-backend";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { DbError } from "@/lib/providers/db/errors";
import { memorySms, type SmsStore } from "@/lib/providers/db/sms";
import { twilioMessaging, type MessagingProvider } from "@/lib/providers/telephony";
import { SMS_TEXT_BACK_LIVE } from "./flag";
import { recordingNotifier, type SmsNotifier } from "./notify";
import type { SmsDeps, SmsTenant } from "./send";

/**
 * Issue #12: the texting store, provider and notifier for this process.
 * Files mode keeps an in-memory store. Postgres mode refuses every call
 * until 0050 is applied and its adapter lands (the #11 and GBP precedent).
 */

export const SMS_LIVE_NOW = SMS_TEXT_BACK_LIVE && CALL_TRACKING_LIVE;

let shared: SmsStore | null = null;
let override: SmsStore | null = null;
let messagingOverride: MessagingProvider | null = null;
const notifier: SmsNotifier = recordingNotifier();

function refusingStore(): SmsStore {
  const refuse = async (): Promise<never> => {
    throw new DbError("not_configured", "sms", {}, "0050 is not applied; the postgres texting store is not wired.");
  };
  return {
    account: refuse,
    accountBySubaccount: refuse,
    createAccount: refuse,
    setRegistration: refuse,
    setTextBackTemplate: refuse,
    closeAccount: refuse,
    logStep: refuse,
    steps: refuse,
    appendConsent: refuse,
    latestConsent: refuse,
    consentEvents: refuse,
    recordMessage: refuse,
    messages: refuse,
    recordAlert: refuse,
    alerts: refuse,
    recordLedger: refuse,
    ledger: refuse,
  };
}

export function smsStore(): SmsStore {
  if (override) return override;
  if (!shared) shared = selectDataBackend() === "postgres" ? refusingStore() : memorySms();
  return shared;
}

/** Twilio behind the flag: with SMS_TEXT_BACK_LIVE false every send refuses before a credential is read. */
export function messaging(): MessagingProvider {
  return messagingOverride ?? twilioMessaging({ live: SMS_TEXT_BACK_LIVE });
}

export function setSmsStoreForTests(store: SmsStore | null): void {
  override = store;
}
export function setMessagingForTests(provider: MessagingProvider | null): void {
  messagingOverride = provider;
}

export async function loadSmsTenant(slug: string): Promise<SmsTenant | null> {
  const [subscription, prospect] = await Promise.all([loadSubscription(slug), loadProspect(slug).catch(() => null)]);
  return {
    slug,
    subscription,
    businessName: prospect?.facts.displayName ?? slug,
    timeZone: ownerTimeZone(prospect?.facts.region),
  };
}

export function smsDeps(): SmsDeps {
  return { sms: smsStore(), calls: callTrackingStore(), messaging: messaging(), notifier, live: SMS_LIVE_NOW };
}
