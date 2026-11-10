import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { fakeTelephony, twilioSignature } from "@/lib/providers/telephony";

/** Shared fixtures for the call tracking tests. No live Twilio anywhere. */

export const ORIGIN = "https://control.example.test";
export const MAIN_SID = `AC${"a".repeat(32)}`;
export const TOKEN = "test-auth-token-0123456789";
export const ENV = { TWILIO_ACCOUNT_SID: MAIN_SID, TWILIO_AUTH_TOKEN: TOKEN };
export const COMMAND = { state: "active", tier: "command" } as const;
export const GROWTH = { state: "active", tier: "growth" } as const;
export const OWNER_PHONE = "(616) 555-0134";
export const callSid = (n: number) => `CA${n.toString(16).padStart(32, "0")}`;

export function world() {
  const store = memoryCallTracking();
  const telephony = fakeTelephony({ available: { "616": ["+16165550100", "+16165550101"] }, account: MAIN_SID });
  return { store, telephony, deps: { store, telephony, live: true, origin: ORIGIN, now: () => new Date("2026-11-10T15:00:00Z") } };
}

/** A mock Twilio delivery, signed the way Twilio signs it. */
export function signed(event: string, params: Record<string, string>, opts: { token?: string; search?: string } = {}) {
  const pairs = Object.entries({ AccountSid: MAIN_SID, ...params }) as Array<[string, string]>;
  const search = opts.search ?? "";
  return {
    search,
    params: pairs,
    signature: twilioSignature(opts.token ?? TOKEN, `${ORIGIN}/api/telephony/twilio/${event}${search}`, pairs),
  };
}
