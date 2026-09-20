import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import { middleware, tenantSlugFromHost } from "./middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";

const SECRET = "0123456789abcdef0123456789abcdef";

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = SECRET;
});

function request(
  host: string,
  path = "/",
  init: { cookie?: string; headers?: Record<string, string> } = {},
): NextRequest {
  const headers = new Headers({ host, ...(init.headers ?? {}) });
  if (init.cookie) headers.set("cookie", init.cookie);
  return new NextRequest(new URL(`http://${host}${path}`), { headers });
}

/**
 * Host to tenant resolution.
 *
 * This is the piece the architecture calls the single worst possible bug in the
 * system: a host that resolves to the wrong tenant, or a host we do not own
 * that resolves to a tenant at all. There is no cache to invalidate yet because
 * there is no tenants table, so what is pinned here is the derivation. When the
 * lookup becomes a database read with a cache, this block grows the explicit
 * invalidation case and it still does not get skipped.
 */
describe("host to tenant resolution", () => {
  it("takes the single label in front of the tenant root", () => {
    expect(tenantSlugFromHost("vandenberg-roofing.northlight.site")).toBe("vandenberg-roofing");
  });

  it("does not treat a lookalike registrable domain as ours", () => {
    expect(tenantSlugFromHost("evil-northlight.site")).toBeNull();
    expect(tenantSlugFromHost("northlight.site.attacker.com")).toBeNull();
    expect(tenantSlugFromHost("notnorthlight.site")).toBeNull();
  });

  it("refuses a nested label rather than guessing which part is the tenant", () => {
    expect(tenantSlugFromHost("a.b.northlight.site")).toBe("");
    expect(tenantSlugFromHost(".northlight.site")).toBe("");
  });

  it("leaves the apex to custom domain lookup", () => {
    expect(tenantSlugFromHost("northlight.site")).toBeNull();
  });
});

describe("preview host gate", () => {
  const host = "vandenberg-roofing.northlight.site";

  it("refuses with 404 and noindex when no token is presented", async () => {
    const res = await middleware(request(host, "/"));
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("refuses with 404 when the token is wrong", async () => {
    const res = await middleware(request(host, "/?k=1.abc.AAAAAAAAAAAAAAAAAAAAAA"));
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("refuses a token minted for another tenant on this host", async () => {
    const token = await mintPreviewToken("alpha-plumbing");
    const res = await middleware(request(host, `/?k=${token}`));
    expect(res.status).toBe(404);
  });

  it("redirects a valid token onto a clean url and sets the cookie", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(host, `/roof-repair?k=${token}`));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.pathname).toBe("/roof-repair");
    // Built from the Host header, so the redirect cannot leave the host it
    // arrived on even when the deployment origin is something else.
    expect(location.host).toBe(host);
    expect(location.search).toBe("");
    expect(res.headers.get("location")).not.toContain(token);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    const cookie = res.cookies.get(PREVIEW_COOKIE);
    expect(cookie?.value).toBe(token);
    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.path).toBe("/");
  });

  it("admits the next navigation on the cookie, with noindex and the slug header", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(host, "/roof-repair", { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/roof-repair");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("x-northlight-slug")).toBe("vandenberg-roofing");
    expect(res.headers.get("x-northlight-host")).toBe(host);
  });

  it("does not admit one tenant's cookie on another tenant's host", async () => {
    const token = await mintPreviewToken("alpha-plumbing");
    const res = await middleware(request(host, "/", { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("refuses a nested preview host outright", async () => {
    const res = await middleware(request("a.b.northlight.site", "/"));
    expect(res.status).toBe(404);
  });
});

describe("other host cases are unchanged", () => {
  it("rewrites the control host into the control segment with no preview headers", async () => {
    const res = await middleware(request("app.northlight.io", "/"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/control");
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });

  it("rewrites localhost into the control segment", async () => {
    const res = await middleware(request("localhost", "/u/abc"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/control/u/abc");
  });

  it("sends an unknown custom domain to the site segment for lookup, with no slug", async () => {
    const res = await middleware(request("vandenbergroofing.com", "/"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site");
    expect(res.headers.get("x-northlight-slug")).toBeNull();
    expect(res.headers.get("x-northlight-host")).toBe("vandenbergroofing.com");
    // Nothing is published yet, so an unresolved custom domain is noindex too.
    // This assertion flips only when the route can prove a published tenant.
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("strips a client supplied tenant header so a visitor cannot name their own tenant", async () => {
    const res = await middleware(
      request("vandenbergroofing.com", "/", { headers: { "x-northlight-slug": "someone-else" } }),
    );
    const overridden = res.headers.get("x-middleware-override-headers") ?? "";
    // The override list is how Next replaces the request headers seen by the
    // route. Assert the mechanism is live before asserting what it omits.
    expect(overridden).toContain("x-northlight-host");
    expect(overridden).not.toContain("x-northlight-slug");
    expect(res.headers.get("x-middleware-request-x-northlight-slug")).toBeNull();
    expect(res.headers.get("x-northlight-slug")).toBeNull();
  });
});
