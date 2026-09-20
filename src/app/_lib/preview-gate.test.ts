import { describe, it, expect } from "vitest";
import { decidePreviewAccess, locationWithoutToken, refusalBody } from "./preview-gate";
import { mintPreviewToken, type PreviewEnv } from "./preview-token";

const env = { PREVIEW_SHARE_SECRET: "0123456789abcdef0123456789abcdef" } as PreviewEnv;
const now = new Date("2026-09-20T12:00:00Z");

function input(overrides: {
  slug?: string;
  pathname?: string;
  query?: string;
  cookieToken?: string | null;
}) {
  return {
    slug: overrides.slug ?? "vandenberg-roofing",
    pathname: overrides.pathname ?? "/",
    query: new URLSearchParams(overrides.query ?? ""),
    cookieToken: overrides.cookieToken ?? null,
    now,
    env,
  };
}

describe("preview gate", () => {
  it("refuses a visit with no token at all", async () => {
    expect(await decidePreviewAccess(input({}))).toEqual({ kind: "refuse", clearCookie: false });
  });

  it("redirects a valid query token onto a clean url and sets the cookie", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    const decision = await decidePreviewAccess(
      input({ pathname: "/roof-replacement", query: `k=${token}&utm_source=email` }),
    );
    if (decision.kind !== "redirect") throw new Error(`expected redirect, got ${decision.kind}`);
    expect(decision.location).toBe("/roof-replacement?utm_source=email");
    expect(decision.location).not.toContain(token);
    expect(decision.cookieValue).toBe(token);
    expect(decision.cookieMaxAge).toBeGreaterThan(0);
  });

  it("admits a later navigation on the cookie alone", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    const decision = await decidePreviewAccess(
      input({ pathname: "/roof-repair", cookieToken: token }),
    );
    expect(decision).toEqual({ kind: "admit", via: "cookie" });
  });

  it("refuses a wrong query token even when a good cookie is present", async () => {
    const good = await mintPreviewToken("vandenberg-roofing", { env, now });
    const decision = await decidePreviewAccess(
      input({ query: "k=1.abc.AAAAAAAAAAAAAAAAAAAAAA", cookieToken: good }),
    );
    expect(decision).toEqual({ kind: "refuse", clearCookie: true });
  });

  it("refuses an empty query token", async () => {
    expect(await decidePreviewAccess(input({ query: "k=" }))).toEqual({
      kind: "refuse",
      clearCookie: true,
    });
  });

  it("refuses a cookie minted for another tenant", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    const decision = await decidePreviewAccess(
      input({ slug: "vandenberg-roofing", cookieToken: token }),
    );
    expect(decision).toEqual({ kind: "refuse", clearCookie: true });
  });

  it("refuses a query token minted for another tenant", async () => {
    const token = await mintPreviewToken("alpha-plumbing", { env, now });
    const decision = await decidePreviewAccess(
      input({ slug: "vandenberg-roofing", query: `k=${token}` }),
    );
    expect(decision).toEqual({ kind: "refuse", clearCookie: true });
  });

  it("refuses an expired cookie and clears it", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now, ttlSeconds: 60 });
    const decision = await decidePreviewAccess({
      ...input({ cookieToken: token }),
      now: new Date(now.getTime() + 120_000),
    });
    expect(decision).toEqual({ kind: "refuse", clearCookie: true });
  });

  it("refuses everything when no secret is configured", async () => {
    const token = await mintPreviewToken("vandenberg-roofing", { env, now });
    const decision = await decidePreviewAccess({
      ...input({ query: `k=${token}` }),
      env: {},
    });
    expect(decision).toEqual({ kind: "refuse", clearCookie: true });
  });
});

describe("locationWithoutToken", () => {
  it("drops only the token parameter", () => {
    expect(locationWithoutToken("/a", new URLSearchParams("k=x&b=1&c=2"))).toBe("/a?b=1&c=2");
  });

  it("returns a bare path when the token was the only parameter", () => {
    expect(locationWithoutToken("/a/b", new URLSearchParams("k=x"))).toBe("/a/b");
  });
});

describe("refusal body", () => {
  it("carries a noindex meta as well as the header, and names no tenant", () => {
    const body = refusalBody();
    expect(body).toContain('name="robots"');
    expect(body).toContain("noindex, nofollow");
    expect(body.toLowerCase()).not.toContain("vandenberg");
  });
});
