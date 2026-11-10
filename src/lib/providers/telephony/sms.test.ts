import { describe, expect, it } from "vitest";
import { checkSmsRequest, fakeSmsSender, unwiredSmsSender } from "./sms";

/**
 * Issue #68: the owner alert send seam. Nothing reaches Twilio.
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

