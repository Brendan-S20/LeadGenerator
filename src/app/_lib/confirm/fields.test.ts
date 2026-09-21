import { describe, expect, it } from "vitest";
import {
  ADOPTABLE_KEYS,
  CONFIRM_FIELDS,
  FACT_KEYS,
  REQUIRED_KEYS,
  fieldLabel,
  isAdoptableKey,
  isFactKey,
} from "./fields";

describe("fields", () => {
  it("every field key is unique", () => {
    expect(new Set(FACT_KEYS).size).toBe(FACT_KEYS.length);
  });

  it("street is not adoptable in v1, a plain typed field", () => {
    expect(isAdoptableKey("street")).toBe(false);
  });

  it("only displayName and phone are adoptable, matching what the real adapter can supply", () => {
    expect([...ADOPTABLE_KEYS].sort()).toEqual(["displayName", "phone"]);
  });

  it("city, region and postalCode are not adoptable: the adapter has no decomposed address", () => {
    expect(isAdoptableKey("city")).toBe(false);
    expect(isAdoptableKey("region")).toBe(false);
    expect(isAdoptableKey("postalCode")).toBe(false);
  });

  it("legalName, email and description are never adoptable", () => {
    expect(isAdoptableKey("legalName")).toBe(false);
    expect(isAdoptableKey("email")).toBe(false);
    expect(isAdoptableKey("description")).toBe(false);
  });

  it("adoptable keys are a subset of all fact keys", () => {
    for (const key of ADOPTABLE_KEYS) expect(isFactKey(key)).toBe(true);
  });

  it("displayName is required", () => {
    expect(REQUIRED_KEYS).toContain("displayName");
  });

  it("isFactKey rejects unknown keys, including Google-only fields", () => {
    expect(isFactKey("rating")).toBe(false);
    expect(isFactKey("reviewCount")).toBe(false);
    expect(isFactKey("photoReference")).toBe(false);
    expect(isFactKey("placeType")).toBe(false);
  });

  it("fieldLabel returns the declared label", () => {
    expect(fieldLabel("displayName")).toBe("Business name");
  });

  it("CONFIRM_FIELDS has no field carrying rating, review or photo data", () => {
    const keys = CONFIRM_FIELDS.map((f) => f.key.toLowerCase());
    for (const banned of ["rating", "review", "photo", "editorial", "populartimes"]) {
      expect(keys.some((k) => k.includes(banned))).toBe(false);
    }
  });
});
