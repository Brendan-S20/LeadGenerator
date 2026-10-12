import { describe, expect, it } from "vitest";
import { PRIVACY_PAGE_APPROVED } from "@/app/control/_components/launch-flags";
import { canStoreInterestEmail } from "./privacy-gate";

describe("interest privacy gate", () => {
  it("stores email only while the privacy page is live", () => {
    expect(PRIVACY_PAGE_APPROVED).toBe(true);
    expect(canStoreInterestEmail(true)).toBe(true);
    expect(canStoreInterestEmail(false)).toBe(false);
    expect(canStoreInterestEmail()).toBe(true);
  });
});
