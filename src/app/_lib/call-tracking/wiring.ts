import { selectDataBackend, storeDb } from "@/app/_lib/data-backend";
import { postgresCallTracking } from "@/lib/providers/db/call-tracking-postgres";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { DbError } from "@/lib/providers/db/errors";
import { memoryCallTracking, type CallTrackingStore } from "@/lib/providers/db/call-tracking";
import { twilioTelephony, type TelephonyProvider } from "@/lib/providers/telephony";
import { CALL_TRACKING_LIVE } from "./flag";

/**
 * Issue #11: the call tracking store and telephony provider for this
 * process. Files mode keeps an in-memory store. Postgres mode uses the
 * adapter over 0049's tables; while 0049 is not applied every call throws the
 * DbError for the missing table, so production still fails closed. If no
 * Postgres handle can be built, the refusing store is used.
 */

let shared: CallTrackingStore | null = null;
let override: CallTrackingStore | null = null;
let telephonyOverride: TelephonyProvider | null = null;

function refusingStore(): CallTrackingStore {
  const refuse = async (): Promise<never> => {
    throw new DbError("not_configured", "callTracking", {}, "0049 is not applied; the postgres call tracking store is not wired.");
  };
  return {
    activeNumber: refuse,
    activeNumbers: refuse,
    allNumbers: refuse,
    numberByE164: refuse,
    saveNumber: refuse,
    setCallerIdMode: refuse,
    enableRecording: refuse,
    disableRecording: refuse,
    recordingGrants: refuse,
    actions: refuse,
    recordCallStart: refuse,
    applyCallEvent: refuse,
    calls: refuse,
    releaseNumber: refuse,
  };
}

function postgresStore(): CallTrackingStore {
  try {
    const helpers = pgHelpersOf(storeDb());
    return helpers ? postgresCallTracking(helpers) : refusingStore();
  } catch {
    return refusingStore();
  }
}

export function callTrackingStore(): CallTrackingStore {
  if (override) return override;
  if (!shared) shared = selectDataBackend() === "postgres" ? postgresStore() : memoryCallTracking();
  return shared;
}

/** Twilio behind the flag: with CALL_TRACKING_LIVE false every call refuses before a credential is read. */
export function telephony(): TelephonyProvider {
  return telephonyOverride ?? twilioTelephony({ live: CALL_TRACKING_LIVE });
}

/** Test hooks. Null restores the real one. */
export function setCallTrackingStoreForTests(store: CallTrackingStore | null): void {
  override = store;
}
export function setTelephonyForTests(provider: TelephonyProvider | null): void {
  telephonyOverride = provider;
}

/**
 * The public origin Twilio calls, for webhook URLs and signature checks:
 * CALL_TRACKING_WEBHOOK_ORIGIN, an https origin with no path. Null when unset
 * or malformed, and every webhook then refuses.
 */
export function webhookOrigin(env: Readonly<Record<string, string | undefined>> = process.env): string | null {
  const raw = env.CALL_TRACKING_WEBHOOK_ORIGIN;
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== "https:" || u.pathname !== "/" || u.search || u.hash || u.username || u.password) return null;
    return u.origin;
  } catch {
    return null;
  }
}

export const WEBHOOK_PATH = "/api/telephony/twilio";
