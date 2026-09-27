import { afterEach, describe, expect, it, vi } from "vitest";
import { mintUnsubscribeToken, unsubscribeComposeDeps, verifyUnsubscribeToken } from "./token";

const env = { OUTBOUND_UNSUBSCRIBE_SECRET: "test-unsubscribe-secret-0123456789abcdef" };
const otherEnv = { OUTBOUND_UNSUBSCRIBE_SECRET: "a-different-secret-0123456789abcdef-xyz" };

afterEach(() => {
  vi.useRealTimers();
  delete process.env.OUTBOUND_UNSUBSCRIBE_SECRET;
});

describe("unsubscribe token", () => {
  it("round trips and returns the normalized address", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    expect(await verifyUnsubscribeToken("owner@example.com", token, { env })).toEqual({ ok: true, email: "owner@example.com" });
  });

  it("is an HMAC over the normalized address: casing and whitespace mint the same token and verify either way", async () => {
    const a = await mintUnsubscribeToken("owner@example.com", { env });
    const b = await mintUnsubscribeToken("  Owner@EXAMPLE.com\t", { env });
    expect(b).toBe(a);
    expect(await verifyUnsubscribeToken(" OWNER@example.COM ", a, { env })).toEqual({ ok: true, email: "owner@example.com" });
  });

  it("does not carry the address", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    expect(token.toLowerCase()).not.toContain("owner");
    expect(token).not.toContain(Buffer.from("owner@example.com").toString("base64url"));
  });

  it("has no expiry: still verifies after the clock moves forward decades", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-23T12:00:00Z"));
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    vi.setSystemTime(new Date("2061-01-01T00:00:00Z"));
    expect(Date.now()).toBe(new Date("2061-01-01T00:00:00Z").getTime());
    expect(await verifyUnsubscribeToken("owner@example.com", token, { env })).toEqual({ ok: true, email: "owner@example.com" });
  });

  it("refuses a token signed with another secret", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env: otherEnv });
    expect(await verifyUnsubscribeToken("owner@example.com", token, { env })).toEqual({ ok: false });
  });

  it("refuses one address's token presented for another address", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    expect(await verifyUnsubscribeToken("victim@example.com", token, { env })).toEqual({ ok: false });
  });

  it("gives one undifferentiated refusal for every kind of bad input", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    for (const bad of [null, undefined, 42, "", "garbage", "1.", "2" + token.slice(1), token.slice(0, -2), token + "<b>"]) {
      expect(await verifyUnsubscribeToken("owner@example.com", bad, { env })).toEqual({ ok: false });
    }
    for (const badEmail of [null, 42, "", "   "]) {
      expect(await verifyUnsubscribeToken(badEmail, token, { env })).toEqual({ ok: false });
    }
  });

  it("fails closed with no secret: mint throws, verify refuses", async () => {
    const token = await mintUnsubscribeToken("owner@example.com", { env });
    await expect(mintUnsubscribeToken("owner@example.com", { env: {} })).rejects.toThrow(/OUTBOUND_UNSUBSCRIBE_SECRET/);
    await expect(mintUnsubscribeToken("owner@example.com", { env: { OUTBOUND_UNSUBSCRIBE_SECRET: "short" } })).rejects.toThrow();
    expect(await verifyUnsubscribeToken("owner@example.com", token, { env: {} })).toEqual({ ok: false });
  });

  it("wires the composer's two dependencies from the process secret", async () => {
    process.env.OUTBOUND_UNSUBSCRIBE_SECRET = env.OUTBOUND_UNSUBSCRIBE_SECRET;
    const deps = unsubscribeComposeDeps("https://app.customerready.app");
    expect(deps.unsubscribeOrigin).toBe("https://app.customerready.app");
    const token = await deps.unsubscribeToken("owner@example.com");
    expect(token).toBe(await mintUnsubscribeToken("owner@example.com", { env }));
  });
});
