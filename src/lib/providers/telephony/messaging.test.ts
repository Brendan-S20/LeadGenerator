import { describe, expect, it } from "vitest";
import { keywordOf } from "@/app/_lib/sms/keywords";
import { inQuietHours } from "@/app/_lib/sms/time";
import { smsSegments } from "./segments";
import { webhookAuthToken } from "./signature";
import { messageTwiml, textBackOfferTwiml } from "./twiml";
import { twilioMessaging } from "./twilio";
import { TelephonyError } from "./types";

const SID = `AC${"a".repeat(32)}`;
const SUB = `AC${"b".repeat(32)}`;
const ENV = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: "test-auth-token-0123456789" };
const REQ = { account: SUB, from: "+16165550100" as const, to: "+16165550177" as const, body: "Hello" };

function mockFetch(status: number, body: unknown) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const fetch = async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status });
  };
  return { calls, fetch };
}

describe("twilioMessaging", () => {
  it("refuses with disabled while SMS_TEXT_BACK_LIVE is false, before reading a credential or calling out", async () => {
    const m = mockFetch(201, {});
    await expect(twilioMessaging({ live: false, env: ENV, fetch: m.fetch }).sendSms(REQ)).rejects.toSatisfy((e: unknown) => e instanceof TelephonyError && e.kind === "disabled");
    expect(m.calls).toHaveLength(0);
  });

  it("refuses without credentials", async () => {
    await expect(twilioMessaging({ live: true, env: {}, fetch: mockFetch(201, {}).fetch }).sendSms(REQ)).rejects.toMatchObject({ kind: "no_credentials" });
  });

  it("posts one message in the subaccount, with the main credentials, and returns Twilio's part count", async () => {
    const m = mockFetch(201, { sid: `SM${"c".repeat(32)}`, num_segments: "2" });
    const out = await twilioMessaging({ live: true, env: ENV, fetch: m.fetch }).sendSms(REQ);
    expect(out).toEqual({ sid: `SM${"c".repeat(32)}`, segments: 2 });
    expect(m.calls[0]!.url).toBe(`https://api.twilio.com/2010-04-01/Accounts/${SUB}/Messages.json`);
    const body = new URLSearchParams(String(m.calls[0]!.init!.body));
    expect(Object.fromEntries(body)).toEqual({ From: "+16165550100", To: "+16165550177", Body: "Hello" });
    expect(String((m.calls[0]!.init!.headers as Record<string, string>).authorization)).toMatch(/^Basic /);
  });

  it("refuses a bad request before sending and never leaks the body or numbers in its error", async () => {
    const m = mockFetch(400, { code: 21610, message: "Attempt to send to unsubscribed recipient +16165550177" });
    const api = twilioMessaging({ live: true, env: ENV, fetch: m.fetch });
    await expect(api.sendSms({ ...REQ, body: "" })).rejects.toMatchObject({ kind: "invalid_request" });
    await expect(api.sendSms({ ...REQ, body: "x".repeat(1601) })).rejects.toMatchObject({ kind: "invalid_request" });
    const err = await api.sendSms(REQ).catch((e: unknown) => e as TelephonyError);
    expect(err).toMatchObject({ kind: "refused", twilioCode: 21610 });
    expect(String((err as Error).message)).not.toMatch(/\+1|Hello|unsubscribed/);
  });

  it("refuses a malformed answer", async () => {
    await expect(twilioMessaging({ live: true, env: ENV, fetch: mockFetch(201, { sid: "nope" }).fetch }).sendSms(REQ)).rejects.toMatchObject({ kind: "malformed_response" });
  });
});

describe("webhookAuthToken with subaccounts", () => {
  it("the main account uses TWILIO_AUTH_TOKEN; a subaccount only through the lookup; otherwise null", () => {
    expect(webhookAuthToken(SID, ENV)).toBe(ENV.TWILIO_AUTH_TOKEN);
    expect(webhookAuthToken(SUB, ENV)).toBeNull();
    expect(webhookAuthToken(SUB, ENV, (s) => (s === SUB ? "sub-token-0123456789abc" : null))).toBe("sub-token-0123456789abc");
    expect(webhookAuthToken(SUB, ENV, () => "short")).toBeNull();
    expect(webhookAuthToken("not-a-sid", ENV, () => "sub-token-0123456789abc")).toBeNull();
    expect(webhookAuthToken(null, ENV)).toBeNull();
  });
});

describe("parts, keywords, quiet hours and TwiML", () => {
  it("a text is 160 characters a part, 70 with an emoji, and longer texts are more parts", () => {
    expect(smsSegments("a".repeat(160))).toBe(1);
    expect(smsSegments("a".repeat(161))).toBe(2);
    expect(smsSegments("a".repeat(306))).toBe(2);
    expect(smsSegments("a".repeat(307))).toBe(3);
    expect(smsSegments(`${"a".repeat(68)}🙂`)).toBe(1);
    expect(smsSegments(`${"a".repeat(69)}🙂`)).toBe(2);
    expect(smsSegments("[]".repeat(40))).toBe(1);
    expect(smsSegments("[]".repeat(41))).toBe(2);
  });

  it("keywords are the word alone", () => {
    expect(keywordOf("Stop")).toBe("stop");
    expect(keywordOf("  UNSUBSCRIBE! ")).toBe("stop");
    expect(keywordOf("start")).toBe("start");
    expect(keywordOf("Help?")).toBe("help");
    expect(keywordOf("stop calling me after 5")).toBeNull();
    expect(keywordOf("")).toBeNull();
  });

  it("quiet hours are 8 PM to 8 AM in the zone given (Brendan, Nov 10 2026: start at 8 PM)", () => {
    const tz = "America/Detroit";
    expect(inQuietHours(new Date("2026-11-11T00:59:00Z"), tz)).toBe(false); // 7:59 PM
    expect(inQuietHours(new Date("2026-11-11T01:00:00Z"), tz)).toBe(true); // 8:00 PM
    expect(inQuietHours(new Date("2026-11-10T12:59:00Z"), tz)).toBe(true); // 7:59 AM
    expect(inQuietHours(new Date("2026-11-10T13:00:00Z"), tz)).toBe(false); // 8:00 AM
  });

  it("escapes everything it speaks or texts", () => {
    expect(messageTwiml("Tom & Jerry's <b>")).toContain("<Message>Tom &amp; Jerry&apos;s &lt;b&gt;</Message>");
    expect(textBackOfferTwiml({ prompt: "A&B", actionUrl: "https://x.test/textback" })).toContain('<Gather input="dtmf" numDigits="1"');
    expect(() => textBackOfferTwiml({ prompt: "x", actionUrl: "http://x.test" })).toThrow();
  });
});
