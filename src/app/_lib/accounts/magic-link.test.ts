import { describe, expect, it } from "vitest";
import { magicLinkSecret, mintMagicLinkToken, verifyMagicLinkToken } from "./magic-link";

const SECRET = "a".repeat(32);
const ENV = { ACCOUNT_MAGIC_LINK_SECRET: SECRET };

describe("magic-link secret", () => {
  it("rejects a missing or too-short secret", () => {
    expect(magicLinkSecret({})).toBeNull();
    expect(magicLinkSecret({ ACCOUNT_MAGIC_LINK_SECRET: "short" })).toBeNull();
  });
});

describe("mintMagicLinkToken / verifyMagicLinkToken", () => {
  it("round trips email and slug", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const verdict = await verifyMagicLinkToken(token, { env: ENV });
    expect(verdict).toMatchObject({ ok: true, email: "owner@example.com", slug: "acme-hvac" });
  });

  it("throws when minting with no secret configured", async () => {
    await expect(mintMagicLinkToken("owner@example.com", "acme-hvac", { env: {} })).rejects.toThrow();
  });

  it("fails closed when verifying with no secret configured", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const verdict = await verifyMagicLinkToken(token, { env: {} });
    expect(verdict).toEqual({ ok: false, reason: "no_secret" });
  });

  it("expires after its ttl", async () => {
    const now = new Date("2026-09-21T00:00:00.000Z");
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV, now, ttlSeconds: 900 });

    const stillValid = await verifyMagicLinkToken(token, { env: ENV, now: new Date(now.getTime() + 899_000) });
    expect(stillValid.ok).toBe(true);

    const expired = await verifyMagicLinkToken(token, { env: ENV, now: new Date(now.getTime() + 900_001) });
    expect(expired).toMatchObject({ ok: false, reason: "expired" });
  });

  it("rejects a tampered email", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const [version, expiry, , slug, sig] = token.split(".");
    const tampered = [version, expiry, Buffer.from("attacker@evil.com").toString("base64url"), slug, sig].join(".");
    const verdict = await verifyMagicLinkToken(tampered, { env: ENV });
    expect(verdict).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a tampered slug: a token for one tenant never admits another", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const [version, expiry, email, , sig] = token.split(".");
    const tampered = [version, expiry, email, Buffer.from("other-tenant").toString("base64url"), sig].join(".");
    const verdict = await verifyMagicLinkToken(tampered, { env: ENV });
    expect(verdict).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a tampered expiry", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const [version, , email, slug, sig] = token.split(".");
    const farFuture = Math.floor(Date.now() / 1000) + 999_999;
    const tampered = [version, farFuture.toString(36), email, slug, sig].join(".");
    const verdict = await verifyMagicLinkToken(tampered, { env: ENV });
    expect(verdict).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("rejects a malformed token outright", async () => {
    expect(await verifyMagicLinkToken("not-a-token", { env: ENV })).toEqual({ ok: false, reason: "malformed" });
    expect(await verifyMagicLinkToken("1.abc.def", { env: ENV })).toEqual({ ok: false, reason: "malformed" });
  });

  it("never verifies a token minted under a different secret", async () => {
    const token = await mintMagicLinkToken("owner@example.com", "acme-hvac", { env: ENV });
    const verdict = await verifyMagicLinkToken(token, { env: { ACCOUNT_MAGIC_LINK_SECRET: "b".repeat(32) } });
    expect(verdict).toEqual({ ok: false, reason: "bad_signature" });
  });
});
