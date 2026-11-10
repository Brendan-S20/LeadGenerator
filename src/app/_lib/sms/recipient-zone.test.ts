import { describe, expect, it } from "vitest";
import { AREA_CODE_ZONES, CONTIGUOUS_US_ZONES, recipientInQuietHours, recipientZones } from "./recipient-zone";
import { sendText } from "./send";
import { messageSid, smsWorld } from "./testing";

const DETROIT = "America/Detroit";

describe("the recipient's zone, from the area code", () => {
  it("reads the area code, not the business", () => {
    expect(recipientZones("+12135550100", DETROIT)).toEqual(["America/Los_Angeles"]);
    expect(recipientZones("+16165550100", "America/Los_Angeles")).toEqual([DETROIT]);
    expect(recipientZones("+16025550100", DETROIT)).toEqual(["America/Phoenix"]);
    expect(recipientZones("+19075550100", DETROIT)).toEqual(["America/Anchorage"]);
    expect(recipientZones("+18085550100", DETROIT)).toEqual(["Pacific/Honolulu"]);
  });

  it("an area code that spans two zones keeps both", () => {
    expect(recipientZones("+18505550100", DETROIT)).toEqual(["America/New_York", "America/Chicago"]);
    expect(recipientZones("+12085550100", DETROIT)).toEqual(["America/Boise", "America/Los_Angeles"]);
  });

  it("an unknown area code falls back to the business's zone and the four contiguous zones", () => {
    expect(AREA_CODE_ZONES.has("604")).toBe(false);
    expect(recipientZones("+16045550100", DETROIT)).toEqual([DETROIT, ...CONTIGUOUS_US_ZONES]);
  });

  it("every zone in the table is one the runtime knows", () => {
    for (const zones of AREA_CODE_ZONES.values()) for (const z of zones) expect(() => new Intl.DateTimeFormat("en-US", { timeZone: z })).not.toThrow();
  });
});

describe("quiet hours in the recipient's local time", () => {
  // 11 PM Eastern is 8 PM Pacific.
  const ELEVEN_PM_ET = new Date("2026-11-11T04:00:00Z");
  // 10:59 PM Eastern is 7:59 PM Pacific.
  const TEN_59_PM_ET = new Date("2026-11-11T03:59:00Z");
  // 10 PM Eastern is 7 PM Pacific.
  const TEN_PM_ET = new Date("2026-11-11T03:00:00Z");
  // 7:30 AM Eastern is 4:30 AM Pacific.
  const SEVEN_THIRTY_AM_ET = new Date("2026-11-10T12:30:00Z");

  it("a Los Angeles number at 7:59 PM its time is not quiet, though it is 10:59 PM at a Michigan business; at 8 PM it is", () => {
    expect(recipientInQuietHours(TEN_59_PM_ET, "+12135550100", DETROIT)).toBe(false);
    expect(recipientInQuietHours(ELEVEN_PM_ET, "+12135550100", DETROIT)).toBe(true);
  });

  it("the 8 PM to 8 AM boundaries, in the recipient's own zone (Brendan, Nov 10 2026: start at 8 PM)", () => {
    const MI = "+16165550100";
    // Detroit in November is UTC-5.
    expect(recipientInQuietHours(new Date("2026-11-11T00:59:00Z"), MI, "America/Los_Angeles")).toBe(false); // 7:59 PM
    expect(recipientInQuietHours(new Date("2026-11-11T01:00:00Z"), MI, "America/Los_Angeles")).toBe(true); // 8:00 PM
    expect(recipientInQuietHours(new Date("2026-11-10T12:59:00Z"), MI, "America/Los_Angeles")).toBe(true); // 7:59 AM
    expect(recipientInQuietHours(new Date("2026-11-10T13:00:00Z"), MI, "America/Los_Angeles")).toBe(false); // 8:00 AM
  });

  it("a New York number at 10 PM its time is quiet, though it is 7 PM at a California business", () => {
    expect(recipientInQuietHours(TEN_PM_ET, "+12125550100", "America/Los_Angeles")).toBe(true);
  });

  it("a two-zone code is quiet when either zone is", () => {
    // 8:30 PM Eastern, 7:30 PM Central: quiet in the panhandle's eastern half only, so quiet.
    expect(recipientInQuietHours(new Date("2026-11-11T01:30:00Z"), "+18505550100", DETROIT)).toBe(true);
    // 7:30 PM Eastern, 6:30 PM Central: open in both.
    expect(recipientInQuietHours(new Date("2026-11-11T00:30:00Z"), "+18505550100", DETROIT)).toBe(false);
  });

  it("an unknown code is held to the narrowest window", () => {
    // 7:30 AM Eastern: quiet in every fallback zone.
    expect(recipientInQuietHours(SEVEN_THIRTY_AM_ET, "+16045550100", DETROIT)).toBe(true);
    // 1 PM Eastern, 10 AM Pacific: open everywhere.
    expect(recipientInQuietHours(new Date("2026-11-10T18:00:00Z"), "+16045550100", DETROIT)).toBe(false);
  });

  it("the send path uses the recipient's zone: an LA customer gets a non-reply at 7:59 PM Pacific, a Michigan one does not at 10:59 PM Eastern", async () => {
    const w = await smsWorld({ now: TEN_59_PM_ET });
    const LA = "+12135550177";
    const MI = "+16165550177";
    const twoDaysAgo = new Date(TEN_59_PM_ET.getTime() - 48 * 60 * 60 * 1000);
    for (const [i, who] of [LA, MI].entries()) {
      await w.sms.recordMessage("kent-plumbing", { direction: "inbound", kind: "inbound", counterpart: who, businessNumber: "+16165550100", body: "hi", segments: 1, providerSid: messageSid(500 + i), at: twoDaysAgo });
    }
    expect((await sendText(w.tenant, { to: LA, body: "Following up", kind: "reply" }, w.deps)).ok).toBe(true);
    expect(await sendText(w.tenant, { to: MI, body: "Following up", kind: "reply" }, w.deps)).toEqual({ ok: false, reason: "quiet_hours" });
  });
});
