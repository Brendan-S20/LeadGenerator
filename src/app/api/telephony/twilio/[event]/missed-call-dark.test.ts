import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "./route";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { callTrackingStore } from "@/app/_lib/call-tracking/wiring";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { growthSmsStore } from "@/app/_lib/growth-sms/wiring";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { smsStore } from "@/app/_lib/sms/wiring";
import { twilioSignature } from "@/lib/providers/telephony";

/**
 * Issues #12 and #68: with the shipped flags (all false), a missed call
 * through the real route and the real wiring is dark end to end. No keypress
 * offer, no owner alert, no text, and no fetch. Credentials are present in the
 * env on purpose, so a send could only be stopped by the flags. The caller
 * text-back (#12) and the owner alert (#68) already exist behind these flags;
 * this only proves they stay shut. Nothing is sent: fetch is a stub.
 */

const SID = `CA${"7".repeat(32)}`;
const ORIGIN = "https://control.example.test";

function missedCall(event: "voice" | "dial" | "amd", extra: Record<string, string>) {
  const pairs = Object.entries({ CallSid: SID, To: "+16165550100", From: "+16165550177", ...extra });
  const signature = twilioSignature("main-auth-token-0123456789", `${ORIGIN}/api/telephony/twilio/${event}`, pairs);
  return POST(
    new NextRequest(`${ORIGIN}/api/telephony/twilio/${event}`, {
      method: "POST",
      body: new URLSearchParams(pairs).toString(),
      headers: { "content-type": "application/x-www-form-urlencoded", "x-twilio-signature": signature },
    }),
    { params: Promise.resolve({ event }) },
  );
}

let fetchStub: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchStub = vi.fn();
  vi.stubGlobal("fetch", fetchStub);
  vi.stubEnv("TWILIO_ACCOUNT_SID", `AC${"a".repeat(32)}`);
  vi.stubEnv("TWILIO_AUTH_TOKEN", "main-auth-token-0123456789");
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("a missed call through the real route with every shipped flag false", () => {
  it("the three shipped flags are false", () => {
    expect({ SMS_TEXT_BACK_LIVE, CALL_TRACKING_LIVE, GROWTH_SMS_ALERTS_LIVE }).toEqual({ SMS_TEXT_BACK_LIVE: false, CALL_TRACKING_LIVE: false, GROWTH_SMS_ALERTS_LIVE: false });
  });

  it("no keypress offer, no owner alert, no text, no fetch", async () => {
    const answers = [
      await missedCall("voice", {}),
      await missedCall("dial", { DialCallStatus: "no-answer", DialCallDuration: "0" }),
      await missedCall("amd", { AnsweredBy: "machine_start" }),
    ];
    for (const res of answers) {
      expect(res.status).toBe(404);
      const body = await res.text();
      expect(body).not.toContain("<Gather");
      expect(body).not.toContain("<Say");
      expect(body).not.toContain("<Dial");
    }
    expect(fetchStub).not.toHaveBeenCalled();
    // Real wiring's stores hold nothing: no consent, no message, no alert, no call.
    expect(await smsStore().messages("kent-plumbing")).toEqual([]);
    expect(await smsStore().consentEvents("kent-plumbing")).toEqual([]);
    expect(await growthSmsStore().alerts("kent-plumbing")).toEqual([]);
    expect(await callTrackingStore().calls("kent-plumbing")).toEqual([]);
    expect(fetchStub).not.toHaveBeenCalled();
  });
});
