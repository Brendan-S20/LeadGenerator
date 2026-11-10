import { describe, expect, it } from "vitest";
import { checkSmsRequest, fakeSmsSender, unwiredSmsSender } from "./sms";
import { plainForwardTwiml } from "./twiml";

/**
 * Issue #68: the owner alert send seam, and the bare forward a downgraded
 * number answers with. Nothing reaches Twilio.
 */

describe("unwiredSmsSender (until the CustomerReady-campaign sender is wired)", () => {
  it("approves no campaign and refuses every send", async () => {
    const s = unwiredSmsSender();
    expect(await s.campaignApproved({ kind: "platform" })).toBe(false);
    await expect(s.send({ channel: { kind: "platform" }, to: "+16165550177", body: "x" })).rejects.toMatchObject({ kind: "disabled" });
  });
});

describe("checkSmsRequest", () => {
  it("refuses a bad number, an empty or long body, and any channel but CustomerReady's own", () => {
    const ok = { channel: { kind: "platform" as const }, to: "+16165550177" as const, body: "hi" };
    expect(() => checkSmsRequest("t", ok)).not.toThrow();
    expect(() => checkSmsRequest("t", { ...ok, to: "+1555" as never })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, body: " " })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, body: "x".repeat(307) })).toThrow();
    expect(() => checkSmsRequest("t", { ...ok, channel: { kind: "client" } as never })).toThrow();
  });

  it("the fake sender checks every request it records", async () => {
    const s = fakeSmsSender();
    await expect(s.send({ channel: { kind: "platform" }, to: "+1555" as never, body: "x" })).rejects.toMatchObject({ kind: "invalid_request" });
    expect(s.sent).toEqual([]);
  });
});

describe("plainForwardTwiml", () => {
  it("dials the owner with nothing logged, detected or recorded, and checks both numbers", () => {
    expect(plainForwardTwiml({ forwardTo: "+16165550134", callerId: "+12485550111" })).toBe(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Dial callerId="+12485550111" timeout="20">+16165550134</Dial></Response>',
    );
    expect(() => plainForwardTwiml({ forwardTo: "+1555" as never, callerId: "+12485550111" })).toThrow();
  });
});
