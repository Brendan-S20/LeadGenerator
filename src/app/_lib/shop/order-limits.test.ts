import { describe, expect, it } from "vitest";
import type { GoodsCheckoutArgs } from "@/lib/providers/billing/stripe-goods-checkout";
import { DbError, isValueRefusal } from "@/lib/providers/db/errors";
import { storableText } from "@/lib/providers/db/storable-text";
import { exceedsStorableTotal } from "./checkout";

const args = (unitCents: number, over: Partial<GoodsCheckoutArgs> = {}) =>
  ({ lines: [{ name: "x", description: null, unitCents, qty: 10 }], shipping: { kind: "pickup" }, automaticTax: false, ...over }) as GoodsCheckoutArgs;

describe("what an order row can hold", () => {
  it("counts the lines, the dearest shipping offered and room for tax", () => {
    expect(exceedsStorableTotal(args(10_000_000))).toBe(false);
    const ship = { kind: "ship", options: [{ label: "a", cents: 0 }, { label: "b", cents: 1 }] } as const;
    expect(exceedsStorableTotal(args(10_000_000, { shipping: ship }))).toBe(true);
    // 76,923,070 at 130% is under $1,000,000; ten cents more is over.
    expect(exceedsStorableTotal(args(7_692_307, { automaticTax: true }))).toBe(false);
    expect(exceedsStorableTotal(args(7_692_308, { automaticTax: true }))).toBe(true);
  });

  it("removes NUL and lone surrogates, and nothing else", () => {
    expect(storableText("a\u0000b\ud800c\udc00d \u{1F600}\n")).toBe("abcd \u{1F600}\n");
  });

  it("reads only a refusal of the values as one", () => {
    for (const code of ["22P05", "22003", "23514", "23502", "23503", "PGRST102"]) expect(isValueRefusal(new DbError("constraint", "op", { code }))).toBe(true);
    for (const code of ["23505", "57014", "40001", "53300", "42501", "PGRST002", null]) expect(isValueRefusal(new DbError("upstream", "op", { code }))).toBe(false);
    expect(isValueRefusal(new Error("23514"))).toBe(false);
  });
});
