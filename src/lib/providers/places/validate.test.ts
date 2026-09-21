import { describe, expect, it } from "vitest";
import { isPlacesError } from "./errors";
import { assertPlaceId, assertQuery } from "./validate";

describe("assertQuery", () => {
  it("trims and returns a valid query", () => {
    expect(assertQuery("  Woodward Plumbing  ")).toBe("Woodward Plumbing");
  });

  it("rejects an empty or whitespace-only query", () => {
    expect(() => assertQuery("")).toThrowError();
    expect(() => assertQuery("   ")).toThrowError();
    try {
      assertQuery("");
      throw new Error("expected assertQuery to throw");
    } catch (err) {
      expect(isPlacesError(err)).toBe(true);
      if (isPlacesError(err)) expect(err.kind).toBe("invalid_request");
    }
  });

  it("rejects a query over 300 characters", () => {
    const long = "a".repeat(301);
    expect(() => assertQuery(long)).toThrowError();
  });

  it("accepts a query at exactly 300 characters", () => {
    const atLimit = "a".repeat(300);
    expect(assertQuery(atLimit)).toBe(atLimit);
  });
});

describe("assertPlaceId", () => {
  it("trims and returns a valid place id", () => {
    expect(assertPlaceId("  fake_place_woodward_plumbing  ")).toBe("fake_place_woodward_plumbing");
  });

  it("rejects an empty, too short, or invalid-character place id", () => {
    for (const bad of ["", "ab", "has a space", "has/slash", "has?query=1"]) {
      expect(() => assertPlaceId(bad)).toThrowError();
    }
  });
});
