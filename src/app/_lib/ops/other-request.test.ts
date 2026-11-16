import { describe, expect, it } from "vitest";
import { isOtherRequestTrade, OTHER_REQUEST_BADGE, OTHER_REQUEST_PREFIX, otherRequestDescription } from "./other-request";

/** Issue #170: the console's own reader of #240's stored contract, `trade = "other: <description>"`. */
describe("otherRequestDescription", () => {
  it("reads the owner's words after the exact prefix", () => {
    expect(otherRequestDescription("other: Dog grooming")).toBe("Dog grooming");
    expect(otherRequestDescription("other:   Mobile   car\ndetailing  ")).toBe("Mobile car detailing");
    expect(isOtherRequestTrade(`${OTHER_REQUEST_PREFIX}Tailor`)).toBe(true);
  });

  it("is not an Other request: a trade id, an empty description, another prefix, a non-string", () => {
    for (const v of ["plumbing", "other: ", "other:   ", "other:Dog grooming", "Other: Dog grooming", "", null, undefined, 3]) {
      expect(otherRequestDescription(v), String(v)).toBeNull();
      expect(isOtherRequestTrade(v)).toBe(false);
    }
  });

  it("keeps a very long stored description readable, and the badge matches #241's label", () => {
    expect(otherRequestDescription(`other: ${"a".repeat(1000)}`)?.length).toBe(403);
    expect(OTHER_REQUEST_BADGE).toBe("Other business: manual review");
  });
});
