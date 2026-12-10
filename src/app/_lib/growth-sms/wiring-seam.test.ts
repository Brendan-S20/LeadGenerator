import { afterEach, describe, expect, it, vi } from "vitest";
import { GROWTH_SMS_ALERTS_LIVE } from "./flag";
import { growthSmsSeam, resolveGrowthSmsSeam } from "./wiring";

/** Issue #68: the real sender is reachable only behind GROWTH_SMS_ALERTS_LIVE. No Twilio call is made. */
afterEach(() => vi.unstubAllGlobals());

describe("growth sms seam wiring", () => {
  it("the shipped flag is false", () => {
    expect(GROWTH_SMS_ALERTS_LIVE).toBe(false);
  });

  it("flag false: the seam is the unwired sender (no approval, send refuses) and no fetch happens", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    for (const seam of [growthSmsSeam(), resolveGrowthSmsSeam(false)]) {
      expect(await seam.sender.campaignApproved({ kind: "platform" })).toBe(false);
      await expect(seam.sender.send({ channel: { kind: "platform" }, to: "+16165550177", body: "x" })).rejects.toMatchObject({ kind: "disabled" });
    }
    expect(f).not.toHaveBeenCalled();
  });

  it("flag true: the seam is the Twilio sender (fails closed without env, still no fetch)", async () => {
    const f = vi.fn();
    vi.stubGlobal("fetch", f);
    const seam = resolveGrowthSmsSeam(true);
    expect(await seam.sender.campaignApproved({ kind: "platform" })).toBe(false);
    await expect(seam.sender.send({ channel: { kind: "platform" }, to: "+16165550177", body: "x" })).rejects.toMatchObject({ kind: "no_credentials" });
    expect(f).not.toHaveBeenCalled();
  });
});
