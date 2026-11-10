import { describe, expect, it, vi } from "vitest";
import { checkSmsRequest, fakeSmsSender, unwiredSmsSender } from "./sms";
import { foldLineType, twilioTelephony, TWILIO_LOOKUP_BASE } from "./twilio";
import { missedCallPromptTwiml, sayThenHangupTwiml } from "./twiml";
import { textable } from "./types";

/**
 * Issue #68: the SMS seam, the line lookup on the #11 adapter, and the
 * missed-call prompt markup. Mock fetch only; nothing reaches Twilio.
 */

const SID = "AC" + "a".repeat(32);
const TOKEN = "secret-token-do-not-log-0001";
const env = { TWILIO_ACCOUNT_SID: SID, TWILIO_AUTH_TOKEN: TOKEN };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("unwiredSmsSender (until #12 lands)", () => {
  it("approves no campaign and refuses every send", async () => {
    const s = unwiredSmsSender();
    expect(await s.campaignApproved({ kind: "platform" })).toBe(false);
    expect(await s.campaignApproved({ kind: "client", slug: "a", account: SID, from: "+16165550100" })).toBe(false);
    await expect(s.send({ channel: { kind: "platform" }, to: "+16165550177", body: "x" })).rejects.toMatchObject({ kind: "disabled" });
  });
});

describe("checkSmsRequest", () => {
  it("refuses a bad number, an empty or long body, and a client channel without its subaccount and number", () => {
    const ok = { channel: { kind: "platform" as const }, to: "+16165550177" as const, body: "hi" };
    expect(() => checkSmsRequest("t", ok)).not.toThrow();
    expect(() => checkSmsRequest("t", { ...ok, to: "+1555" as never })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, body: " " })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, body: "x".repeat(307) })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, channel: { kind: "client", slug: "a", account: "nope", from: "+16165550100" } })).toThrow();
  });

  it("the fake sender checks every request it records", async () => {
    const s = fakeSmsSender();
    await expect(s.send({ channel: { kind: "platform" }, to: "+1555" as never, body: "x" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(s.sent).toEqual([]);
  });
});

describe("twilioTelephony.lookupLineType", () => {
  it("refuses with disabled before any request while the flags are off", async () => {
    const fetch = vi.fn();
    await expect(twilioTelephony({ live: false, env, fetch }).lookupLineType({ e164: "+12485550111" })).rejects.toMatchObject({ kind: "disabled" });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("asks Lookup v2 for line type intelligence with basic auth and folds the answer", async () => {
    const fetch = vi.fn(async () => json(200, { line_type_intelligence: { type: "landline" } }));
    expect(await twilioTelephony({ live: true, env, fetch }).lookupLineType({ e164: "+12485550111" })).toBe("landline");
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`${TWILIO_LOOKUP_BASE}/%2B12485550111?Fields=line_type_intelligence`);
    expect((init.headers as Record<string, string>).authorization).toBe(`Basic ${Buffer.from(`${SID}:${TOKEN}`).toString("base64")}`);
  });

  it("errors carry no number or token", async () => {
    const fetch = vi.fn(async () => json(404, { code: 20404, message: "+12485550111 not found" }));
    const err = await twilioTelephony({ live: true, env, fetch })
      .lookupLineType({ e164: "+12485550111" })
      .catch((e: Error) => e);
    expect(String((err as Error).message)).not.toMatch(/2485550111|secret/);
  });

  it("only mobile and non-fixed VoIP are textable", () => {
    expect(["mobile", "nonFixedVoip", "landline", "fixedVoip", "tollFree", null].map((t) => textable(foldLineType(t)))).toEqual([true, true, false, false, false, false]);
  });
});

describe("missed-call prompt markup", () => {
  it("gathers one digit and hangs up when nothing is pressed; text is escaped", () => {
    const xml = missedCallPromptTwiml({ prompt: "Press 1 for <Bob & Sons>", actionUrl: "https://c.test/api/telephony/twilio/gather" });
    expect(xml).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Gather input="dtmf" numDigits="1" timeout="6" action="https://c.test/api/telephony/twilio/gather" method="POST"><Say>Press 1 for &lt;Bob &amp; Sons&gt;</Say></Gather><Hangup/></Response>',
    );
    expect(sayThenHangupTwiml("Thanks.")).toContain("<Say>Thanks.</Say><Hangup/>");
  });
});
