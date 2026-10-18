import { describe, expect, it } from "vitest";
import { US_STATE_CODES, US_STATE_LIST, normalizeState, ownerTimeZone, stateName, timeZoneForState } from "./us-states";

describe("US_STATE_LIST", () => {
  it("has the fifty states plus DC, each code once", () => {
    expect(US_STATE_LIST).toHaveLength(51);
    expect(new Set(US_STATE_CODES).size).toBe(51);
    expect(US_STATE_CODES).toContain("DC");
  });

  it("names a zone the runtime knows for every state", () => {
    for (const s of US_STATE_LIST) {
      expect(() => new Intl.DateTimeFormat("en-US", { timeZone: s.timeZone })).not.toThrow();
    }
  });
});

describe("normalizeState", () => {
  it("reads a code or a full name, case blind", () => {
    expect(normalizeState("mi")).toBe("MI");
    expect(normalizeState(" Michigan ")).toBe("MI");
    expect(normalizeState("new  york")).toBe("NY");
    expect(normalizeState("District of Columbia")).toBe("DC");
  });

  it("returns null for anything else", () => {
    expect(normalizeState("Ontario")).toBeNull();
    expect(normalizeState("")).toBeNull();
    expect(normalizeState(null)).toBeNull();
    expect(normalizeState(undefined)).toBeNull();
    expect(normalizeState("PR")).toBeNull();
  });
});

describe("timeZoneForState", () => {
  it("uses the most populous zone for a split state", () => {
    expect(timeZoneForState("TX")).toBe("America/Chicago");
    expect(timeZoneForState("TN")).toBe("America/Chicago");
    expect(timeZoneForState("FL")).toBe("America/New_York");
    expect(timeZoneForState("OR")).toBe("America/Los_Angeles");
  });

  it("defaults to Eastern for an unknown or missing state", () => {
    expect(timeZoneForState(null)).toBe("America/New_York");
    expect(timeZoneForState("ZZ")).toBe("America/New_York");
  });

  it("reads a business's region, code or name, to its zone", () => {
    expect(ownerTimeZone("Texas")).toBe("America/Chicago");
    expect(ownerTimeZone("ca")).toBe("America/Los_Angeles");
    expect(ownerTimeZone(undefined)).toBe("America/New_York");
    expect(ownerTimeZone("Ontario")).toBe("America/New_York");
  });

  it("names a state from its code", () => {
    expect(stateName("OK")).toBe("Oklahoma");
    expect(stateName("ZZ")).toBeNull();
  });
});
