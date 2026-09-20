import { describe, it, expect } from "vitest";
import {
  DEFAULT_PREVIEW_TTL_SECONDS,
  PREVIEW_COOKIE_MAX_AGE_SECONDS,
  constantTimeEquals,
  cookieMaxAgeFor,
  mintPreviewToken,
  previewSecret,
  verifyPreviewToken,
  type PreviewEnv,
} from "./preview-token";

const env = { PREVIEW_SHARE_SECRET: "0123456789abcdef0123456789abcdef" } as PreviewEnv;
const other = { PREVIEW_SHARE_SECRET: "fedcba9876543210fedcba9876543210" } as PreviewEnv;
const now = new Date("2026-09-20T12:00:00Z");

describe("preview token", () => {
  it("mints a token that verifies for its own slug", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    const verdict = await verifyPreviewToken("vandenberg-roofing", token, { env, now });
    expect(verdict.ok).toBe(true);
  });

  it("carries its expiry in the token and defaults to thirty days", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    const verdict = await verifyPreviewToken("vandenberg-roofing", token, { env, now });
    if (!verdict.ok) throw new Error("expected a valid token");
    const seconds = Math.round((verdict.expiresAt.getTime() - now.getTime()) / 1000);
    expect(seconds).toBe(DEFAULT_PREVIEW_TTL_SECONDS);
  });

  it("is url safe", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    expect(token).toMatch(/^1\.[0-9a-z]+\.[A-Za-z0-9_-]{22}$/);
    expect(encodeURIComponent(token)).toBe(token);
  });
});

/**
 * Tenant isolation. A preview token is the only thing standing between one
 * prospect's unpublished site and anyone who guesses a subdomain, and a token
 * that admits the wrong tenant is the same class of defect as a stale host
 * mapping. These cases do not get skipped.
 */
describe("preview token isolation", () => {
  it("refuses a token minted for a different slug", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    const verdict = await verifyPreviewToken("beta-plumbing", token, { env, now });
    expect(verdict).toEqual({ ok: false, reason: "bad_signature" });
  });

  it("refuses a token whose slug is a prefix of the real one", async () => {
    const token = await mintPreviewToken("alpha", { env, now });
    expect(await verifyPreviewToken("alpha-plumbing", token, { env, now })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a token minted under a different secret", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env: other, now });
    expect(await verifyPreviewToken("alpha-plumbing", token, { env, now })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a token whose expiry was extended by hand", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    const parts = token.split(".");
    const forged = `1.${(Number.parseInt(parts[1] ?? "0", 36) + 86400).toString(36)}.${parts[2]}`;
    expect(await verifyPreviewToken("alpha-plumbing", forged, { env, now })).toEqual({
      ok: false,
      reason: "bad_signature",
    });
  });

  it("refuses a token past its expiry", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now, ttlSeconds: 60 });
    const later = new Date(now.getTime() + 61_000);
    expect(await verifyPreviewToken("alpha-plumbing", token, { env, now: later })).toEqual({
      ok: false,
      reason: "expired",
    });
  });
});

describe("preview token, hostile input", () => {
  const cases: Array<[string, string]> = [
    ["empty", ""],
    ["no structure", "letmein"],
    ["wrong version", "2.abc.AAAAAAAAAAAAAAAAAAAAAA"],
    ["too many parts", "1.abc.AAAAAAAAAAAAAAAAAAAAAA.extra"],
    ["path traversal", "../../etc/passwd"],
    ["sql shaped", "1' or '1'='1"],
    ["non base36 expiry", "1.ZZZZ.AAAAAAAAAAAAAAAAAAAAAA"],
  ];

  for (const [name, token] of cases) {
    it(`refuses ${name}`, async () => {
      const verdict = await verifyPreviewToken("alpha-plumbing", token, { env, now });
      expect(verdict.ok).toBe(false);
    });
  }

  it("refuses a slug that is not a dns label", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    expect(await verifyPreviewToken("alpha.plumbing", token, { env, now })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});

describe("preview token, configuration", () => {
  it("fails closed with no secret configured", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    const verdict = await verifyPreviewToken("alpha-plumbing", token, {
      env: {},
      now,
    });
    expect(verdict).toEqual({ ok: false, reason: "no_secret" });
  });

  it("treats a short secret as no secret", () => {
    expect(previewSecret({ PREVIEW_SHARE_SECRET: "tooshort" } as PreviewEnv)).toBeNull();
    expect(previewSecret(env)).not.toBeNull();
  });

  it("refuses to mint without a secret rather than returning an unusable link", async () => {
    await expect(
      mintPreviewToken("alpha-plumbing", { env: {}, now }),
    ).rejects.toThrow(/PREVIEW_SHARE_SECRET/);
  });
});

describe("cookie lifetime", () => {
  it("caps at the cookie maximum", () => {
    const far = new Date(now.getTime() + 365 * 24 * 3600 * 1000);
    expect(cookieMaxAgeFor(far, now)).toBe(PREVIEW_COOKIE_MAX_AGE_SECONDS);
  });

  it("never goes negative", () => {
    expect(cookieMaxAgeFor(new Date(now.getTime() - 5000), now)).toBe(0);
  });

  it("tracks a short lived token", () => {
    expect(cookieMaxAgeFor(new Date(now.getTime() + 600_000), now)).toBe(600);
  });
});

describe("constantTimeEquals", () => {
  it("matches equal strings and rejects everything else", () => {
    expect(constantTimeEquals("abc", "abc")).toBe(true);
    expect(constantTimeEquals("abc", "abd")).toBe(false);
    expect(constantTimeEquals("abc", "abcd")).toBe(false);
    expect(constantTimeEquals("", "")).toBe(true);
  });
});
