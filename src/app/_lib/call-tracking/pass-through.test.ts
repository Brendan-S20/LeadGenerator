import { describe, expect, it } from "vitest";
import type { TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import { passThroughForward, realBusinessNumber } from "./pass-through";

const number: TrackingNumberRow = {
  id: "n1",
  slug: "alpha",
  source: "site",
  e164: "+16165550100",
  providerSid: `PN${"1".repeat(32)}`,
  providerAccount: `AC${"a".repeat(32)}`,
  forwardTo: "+16165550134",
  callerIdMode: "tracking",
  recordingEnabled: true,
  recordingGrantId: "g1",
  provisionedAt: "2026-11-10T15:00:00.000Z",
  releasedAt: null,
};

describe("realBusinessNumber", () => {
  it("is the confirmed phone on record, else the number calls forwarded to", () => {
    expect(realBusinessNumber(number, "(616) 555-0177")).toBe("+16165550177");
    expect(realBusinessNumber(number, null)).toBe("+16165550134");
    expect(realBusinessNumber(number, "not a phone")).toBe("+16165550134");
  });

  it("never forwards a number to itself", () => {
    expect(realBusinessNumber(number, "(616) 555-0100")).toBe("+16165550134");
  });
});

describe("passThroughForward", () => {
  it("dials the business with the caller's number and nothing else: no recording, notice, detection or callbacks, whatever the number's settings", () => {
    const xml = passThroughForward(number, { from: "+12485550111", ownerPhone: "(616) 555-0134" });
    expect(xml).toContain('<Dial callerId="+12485550111"');
    expect(xml).toContain("<Number>+16165550134</Number>");
    expect(xml).not.toMatch(/record=|<Say>|machineDetection|action=|amdStatusCallback/);
  });

  it("shows the tracking number for a withheld caller", () => {
    expect(passThroughForward(number, { from: "anonymous", ownerPhone: null })).toContain('callerId="+16165550100"');
  });
});
