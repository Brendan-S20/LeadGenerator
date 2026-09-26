import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { isSameOrigin, opsCsrfToken, verifyOpsCsrf } from "./csrf";

/**
 * The console-write CSRF controls (INV-28 clause 5 amendment). These are gate
 * tests: a broken origin or token check is a path to a cross-site write.
 */

const SECRET = "z".repeat(40);
const env = { OPS_SESSION_SIGNING_SECRET: SECRET };
const COOKIE = "w1.11111111-1111-4111-8111-111111111111.9999999999999.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

describe("opsCsrfToken / verifyOpsCsrf", () => {
  it("mints no token without a sufficient signing secret, so a write is refused", () => {
    expect(opsCsrfToken(COOKIE, {})).toBeNull();
    expect(opsCsrfToken(COOKIE, { OPS_SESSION_SIGNING_SECRET: "short" })).toBeNull();
    expect(opsCsrfToken("", env)).toBeNull();
  });

  it("is stable per cookie value and differs across sessions", () => {
    const a = opsCsrfToken(COOKIE, env);
    expect(a).not.toBeNull();
    expect(opsCsrfToken(COOKIE, env)).toBe(a);
    expect(opsCsrfToken(`${COOKIE}x`, env)).not.toBe(a);
  });

  it("verifies a matching token and refuses everything else", () => {
    const token = opsCsrfToken(COOKIE, env) as string;
    expect(verifyOpsCsrf(COOKIE, token, env)).toBe(true);
    expect(verifyOpsCsrf(COOKIE, `${token}x`, env)).toBe(false);
    expect(verifyOpsCsrf(COOKIE, "", env)).toBe(false);
    expect(verifyOpsCsrf(COOKIE, null, env)).toBe(false);
    // A token minted for another session does not verify for this one.
    expect(verifyOpsCsrf(COOKIE, opsCsrfToken(`${COOKIE}x`, env) as string, env)).toBe(false);
    // No secret means no verification passes.
    expect(verifyOpsCsrf(COOKIE, token, {})).toBe(false);
  });
});

describe("isSameOrigin", () => {
  const make = (headers: Record<string, string>) =>
    new NextRequest("http://localhost/control/ops/stock/act", { method: "POST", headers: { host: "localhost:3000", ...headers } });

  it("accepts a same-origin request by Origin", () => {
    expect(isSameOrigin(make({ origin: "http://localhost:3000" }))).toBe(true);
  });

  it("refuses a cross-origin Origin", () => {
    expect(isSameOrigin(make({ origin: "http://evil.example" }))).toBe(false);
  });

  it("falls back to Referer when Origin is absent", () => {
    expect(isSameOrigin(make({ referer: "http://localhost:3000/ops/stock" }))).toBe(true);
    expect(isSameOrigin(make({ referer: "http://evil.example/x" }))).toBe(false);
  });

  it("fails closed when neither header is present", () => {
    expect(isSameOrigin(make({}))).toBe(false);
  });
});
