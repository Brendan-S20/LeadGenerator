import { describe, expect, it } from "vitest";
import { facts } from "@/app/_lib/ops/testing";
import { checkModelProductCopy } from "./product-copy";

const record = facts({ displayName: "Alpha Apparel" });
const DASH = String.fromCharCode(0x2014);

describe("checkModelProductCopy (issue #175, model-written product copy)", () => {
  it("passes plain product wording", () => {
    expect(checkModelProductCopy("Midweight cotton hoodie with a front pocket. Embroidered here.", record)).toEqual({ ok: true });
  });

  it("refuses a banned phrase or AI tell, a long dash and a rating", () => {
    const tell = checkModelProductCopy("Unlock your best look with our state of the art hoodie.", record);
    expect(tell.ok).toBe(false);
    expect(!tell.ok && tell.reasons).toContain("phrase");
    const dash = checkModelProductCopy(`A hoodie ${DASH} soft and warm.`, record);
    expect(!dash.ok && dash.reasons).toContain("dash");
    const rating = checkModelProductCopy("Rated 4.9 stars by 200 customers.", record);
    expect(!rating.ok && rating.reasons).toContain("rating");
  });

  it("refuses a claim the confirmed record does not carry", () => {
    const result = checkModelProductCopy("Free shipping and a lifetime warranty on every hoodie.", record);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.reasons).toContain("record");
  });
});
