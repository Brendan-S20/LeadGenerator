import { describe, expect, it } from "vitest";
import { handleTwilioWebhook } from "@/app/_lib/call-tracking/webhook";
import { callSid } from "@/app/_lib/call-tracking/testing";
import { twilioSignature } from "@/lib/providers/telephony";
import { SMS_TEXT_BACK_LIVE } from "./flag";
import { BUSINESS, CUSTOMER, ENV, messageSid, ORIGIN, signedSms, smsWorld, SUB_SID, SUB_TOKEN } from "./testing";
import { handleInboundSms, onDialEnded } from "./webhook";

/**
 * Issue #68 / #12: Twilio test credentials cannot place a real inbound call or
 * text, so inbound is proven here with requests signed exactly as Twilio signs
 * them (X-Twilio-Signature, HMAC-SHA1 of URL + sorted params). The flag is
 * true only inside these deps; on main it stays false and the routes 404.
 */

async function dialDeps() {
  const w = await smsWorld();
  const sid = callSid(1);
  await w.calls.recordCallStart(w.number, { providerCallSid: sid, caller: CUSTOMER, at: w.deps.now!() });
  const pairs: Array<[string, string]> = [
    ["AccountSid", SUB_SID],
    ["CallSid", sid],
    ["To", BUSINESS],
    ["DialCallStatus", "no-answer"],
    ["DialCallDuration", "0"],
  ];
  const deps = {
    live: true,
    origin: ORIGIN,
    env: ENV,
    subaccountToken: w.deps.subaccountToken,
    subaccountOwner: (sid: string) => w.sms.accountBySubaccount(sid),
    store: () => w.calls,
    onDialEnded: (call: Parameters<typeof onDialEnded>[0], number: Parameters<typeof onDialEnded>[1]) => onDialEnded(call, number, w.deps),
  };
  return { w, pairs, deps };
}

describe("signed simulated Twilio webhooks (flag true only in this test)", () => {
  it("the texting flag is false on main", () => {
    expect(SMS_TEXT_BACK_LIVE).toBe(false);
  });

  it("a signed missed call (dial no-answer) is offered a text-back", async () => {
    const { w, pairs, deps } = await dialDeps();
    const signature = twilioSignature(SUB_TOKEN, `${ORIGIN}/api/telephony/twilio/dial`, pairs);
    const answer = await handleTwilioWebhook("dial", { search: "", params: pairs, signature }, deps);
    expect(answer.status).toBe(200);
    expect(answer.body).toContain("<Gather");
    expect(answer.body).toContain(`${ORIGIN}/api/telephony/twilio/textback`);
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("the same missed call with a bad signature is rejected with 403 and offers nothing", async () => {
    const { w, pairs, deps } = await dialDeps();
    const forged = twilioSignature("wrong-token-0123456789abc", `${ORIGIN}/api/telephony/twilio/dial`, pairs);
    const answer = await handleTwilioWebhook("dial", { search: "", params: pairs, signature: forged }, deps);
    expect(answer.status).toBe(403);
    expect(answer.body).not.toContain("<Gather");
    expect((await handleTwilioWebhook("dial", { search: "", params: pairs, signature: null }, deps)).status).toBe(403);
    expect(w.messaging.sent).toHaveLength(0);
  });

  it("a signed inbound text is recorded once for the business", async () => {
    const w = await smsWorld();
    const out = await handleInboundSms(signedSms("sms", { MessageSid: messageSid(1), From: CUSTOMER, To: BUSINESS, Body: "Can you come Thursday?", NumSegments: "1" }), w.deps);
    expect(out).toMatchObject({ status: 200, xml: true });
    expect(await w.sms.messages("kent-plumbing")).toHaveLength(1);
  });

  it("the same inbound text with a bad signature is rejected with 403 and records nothing", async () => {
    const w = await smsWorld();
    const params = { MessageSid: messageSid(1), From: CUSTOMER, To: BUSINESS, Body: "Can you come Thursday?", NumSegments: "1" };
    const out = await handleInboundSms(signedSms("sms", params, { token: "wrong-token-0123456789abc" }), w.deps);
    expect(out.status).toBe(403);
    expect(await w.sms.messages("kent-plumbing")).toHaveLength(0);
    expect(w.notifier.notices).toHaveLength(0);
  });
});
