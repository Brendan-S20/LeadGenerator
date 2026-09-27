import { describe, expect, it } from "vitest";
import { buildUnsubscribeUrl, readUnsubscribeParams, UNSUBSCRIBE_PATH } from "./unsubscribe";

describe("unsubscribe URL contract", () => {
  it("round-trips the normalized address and the token, with no address in plain text", () => {
    const url = new URL(buildUnsubscribeUrl({ origin: "https://app.customerready.test/any/path", normalizedEmail: "o'brien+x@shop.test", token: "tok_abcdefghijklmnop" }));
    expect(url.origin + url.pathname).toBe(`https://app.customerready.test${UNSUBSCRIBE_PATH}`);
    expect(url.toString()).not.toContain("shop.test");
    expect(readUnsubscribeParams(url.searchParams)).toEqual({ email: "o'brien+x@shop.test", token: "tok_abcdefghijklmnop" });
  });

  it("returns null for a missing or unreadable parameter rather than guessing", () => {
    expect(readUnsubscribeParams(new URLSearchParams("t=abc"))).toBeNull();
    expect(readUnsubscribeParams(new URLSearchParams("a=b3duZXJAdy50ZXN0"))).toBeNull();
    expect(readUnsubscribeParams(new URLSearchParams("a=%%%&t=abc"))).toBeNull();
  });

  it("refuses a plain-http origin other than localhost", () => {
    expect(() => buildUnsubscribeUrl({ origin: "http://app.customerready.test", normalizedEmail: "a@b.test", token: "t" })).toThrow();
    expect(buildUnsubscribeUrl({ origin: "http://localhost:3000", normalizedEmail: "a@b.test", token: "t" })).toMatch(/^http:\/\/localhost:3000\/api\/unsubscribe\?/);
  });
});
