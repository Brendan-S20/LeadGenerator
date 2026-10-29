import { beforeAll, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { CONTROL_SECURITY_HEADERS, middleware } from "./middleware";

/**
 * Issue #57: the control host sends framing, content-type and referrer
 * headers on every response the middleware answers, so a sign-in, checkout
 * or ops page cannot be framed. Tenant hosts are out of scope and unchanged.
 */

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
});

const request = (host: string, path: string) => new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host }) });

const EXPECTED = {
  "content-security-policy": "frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
};

describe("control host security headers", () => {
  it("are the four the issue names, and no script CSP", () => {
    expect(Object.keys(CONTROL_SECURITY_HEADERS).map((h) => h.toLowerCase()).sort()).toEqual(Object.keys(EXPECTED).sort());
    expect(CONTROL_SECURITY_HEADERS["Content-Security-Policy"]).not.toMatch(/script-src|default-src/);
  });

  it("ride every control page, the five the issue names first, and the public assets and refusals too", async () => {
    for (const path of ["/account", "/checkout/cs_test_x", "/claim/vandenberg-roofing", "/confirm", "/ops", "/ops/intake", "/", "/start", "/terms", "/privacy", "/logo.svg", "/_media/x/y.jpg"]) {
      const res = await middleware(request("localhost", path));
      for (const [name, value] of Object.entries(EXPECTED)) expect(res.headers.get(name), `${path} ${name}`).toBe(value);
    }
  });

  it("leave tenant hosts as they were", async () => {
    const res = await middleware(request("vandenberg-roofing.customerready.app", "/"));
    expect(res.headers.get("x-frame-options")).toBeNull();
    expect(res.headers.get("content-security-policy") ?? "").not.toContain("frame-ancestors 'none'");
  });
});
