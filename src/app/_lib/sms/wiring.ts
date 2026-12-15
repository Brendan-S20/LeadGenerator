import { loadSubscription } from "@/app/_lib/billing/store";
import { withSpikeMail } from "@/app/_lib/ops/sms-spike-mail";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { loadProspect } from "@/app/_lib/sites/store";
import { ownerTimeZone } from "@/lib/geo/us-states";
import { DbError } from "@/lib/providers/db/errors";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { memorySms, type SmsStore } from "@/lib/providers/db/sms";
import { postgresSmsStore } from "@/lib/providers/db/sms-postgres";
import { twilioLineType, twilioMessaging, twilioSubaccountTokens, type MessagingProvider, type SubaccountTokenLookup } from "@/lib/providers/telephony";
import { SMS_LINE_LOOKUP_LIVE, SMS_TEXT_BACK_LIVE } from "./flag";
import { reserveLookup } from "./lookup-cap";
import { unwiredLineTypeLookup, type LineTypeLookup } from "./line-type";
import type { SmsNotifier } from "./notify";
import { ownerNotifier } from "./owner-notices";
import type { SmsDeps, SmsTenant } from "./send";

/**
 * Issue #12: the texting store, provider and notifier for this process.
 * Files mode keeps one in-memory store. Postgres mode uses
 * `postgresSmsStore` when the `Db` in hand is the shared adapter, and
 * refuses every call otherwise (fail closed: consent and opt-outs are never
 * kept only in memory on a postgres deployment). Migration 0050 is NOT
 * APPLIED, so the postgres store cannot work against the live database yet;
 * nothing reaches it while SMS_TEXT_BACK_LIVE is false, and the flag must not
 * turn on before 0050 is approved and applied.
 */

export const SMS_LIVE_NOW = SMS_TEXT_BACK_LIVE && CALL_TRACKING_LIVE;

let shared: SmsStore | null = null;
let override: SmsStore | null = null;
let messagingOverride: MessagingProvider | null = null;
const notifier: SmsNotifier = withSpikeMail(ownerNotifier());

function refusingStore(): SmsStore {
  const refuse = async (): Promise<never> => {
    throw new DbError("not_configured", "sms", {}, "The postgres texting store needs the shared adapter.");
  };
  return {
    account: refuse,
    accountBySubaccount: refuse,
    openAccountSlugs: refuse,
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
    spikeAlertsSince: refuse,
    recordLedger: refuse,
    ledger: refuse,
  };
}

/** The postgres store over the shared adapter, or the refusing store. Never throws. */
function appPostgresStore(): SmsStore {
  try {
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresSmsStore(helpers) : refusingStore();
  } catch {
    return refusingStore();
  }
}

export function smsStore(): SmsStore {
  if (override) return override;
  if (selectDataBackend() === "postgres") return appPostgresStore();
  return (shared ??= memorySms());
}

/** Twilio behind the flag: with SMS_TEXT_BACK_LIVE false every send refuses before a credential is read. */
export function messaging(): MessagingProvider {
  return messagingOverride ?? twilioMessaging({ live: SMS_TEXT_BACK_LIVE });
}

/**
 * Issue #12 / #68: the token a client subaccount signs its webhook
 * deliveries with. Only for a subaccount a tenant's open texting account
 * names (`accountBySubaccount`), and only then asked of Twilio with the main
 * credentials. Behind CALL_TRACKING_LIVE, which every Twilio webhook route
 * needs before it reads a signature: with it false nothing is asked. Any
 * failure is null, and the delivery is refused (403).
 */
const subaccountTokens = twilioSubaccountTokens({ live: CALL_TRACKING_LIVE });

export function subaccountTokenLookup(
  store: () => SmsStore = smsStore,
  tokens: { authToken(sid: string): Promise<string | null> } = subaccountTokens,
): SubaccountTokenLookup {
  return async (accountSid) => {
    const account = await store()
      .accountBySubaccount(accountSid)
      .catch(() => null);
    if (!account || account.closedAt !== null || account.subaccountSid !== accountSid) return null;
    return tokens.authToken(accountSid);
  };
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

/** One per process, so its day of remembered answers is shared between webhooks. */
const carrierLineTypes = twilioLineType({ live: SMS_LINE_LOOKUP_LIVE, reserve: (slug) => reserveLookup(slug) });

export function lineTypeLookup(live: boolean = SMS_LINE_LOOKUP_LIVE): LineTypeLookup {
  return live ? carrierLineTypes : unwiredLineTypeLookup;
}

export function smsDeps(): SmsDeps {
  return { sms: smsStore(), calls: callTrackingStore(), messaging: messaging(), notifier, live: SMS_LIVE_NOW, lineType: lineTypeLookup() };
}
