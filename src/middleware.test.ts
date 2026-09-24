import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import { isControlHost, middleware, tenantSlugFromHost } from "./middleware";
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
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("replaces a client supplied tenant header so a visitor cannot name their own tenant", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(
      request(host, "/", {
        cookie: `${PREVIEW_COOKIE}=${token}`,
        headers: { "x-northlight-slug": "someone-else" },
      }),
    );
    const overridden = res.headers.get("x-middleware-override-headers") ?? "";
    // The override list is how Next replaces the request headers seen by the
    // route. Assert the mechanism is live before asserting what it carries.
    expect(overridden).toContain("x-northlight-host");
    expect(overridden).toContain("x-northlight-slug");
    expect(res.headers.get("x-middleware-request-x-northlight-slug")).toBe("vandenberg-roofing");
    expect(res.headers.get("x-northlight-slug")).toBe("vandenberg-roofing");
  });
});

describe("control hosts", () => {
  it("rewrites the control host into the control segment with no preview headers", async () => {
    const res = await middleware(request("app.northlight.io", "/"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/control");
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });

  it("rewrites localhost into the control segment", async () => {
    const res = await middleware(request("localhost", "/u/abc"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/control/u/abc");
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });

  it("rewrites a vercel.app deployment host into the control segment", async () => {
    const res = await middleware(
      request("lead-generator-abc123-brendan-s20s-projects.vercel.app", "/claim"),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/control/claim");
    expect(res.headers.get("x-northlight-slug")).toBeNull();
    // The deployment address is never the canonical home, so it is never
    // indexed, unlike the control domain itself.
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("recognizes only the control domain, localhost and the vercel.app suffix", () => {
    expect(isControlHost("app.northlight.io")).toBe(true);
    expect(isControlHost("localhost")).toBe(true);
    expect(isControlHost("lead-generator-git-main-brendan-s20s-projects.vercel.app")).toBe(true);
    // Suffix match is on the dot, so a lookalike registrable domain misses.
    expect(isControlHost("evilvercel.app")).toBe(false);
    expect(isControlHost("vercel.app.attacker.com")).toBe(false);
    expect(isControlHost("vandenbergroofing.com")).toBe(false);
    expect(isControlHost("vandenberg-roofing.northlight.site")).toBe(false);
  });
});

/**
 * Unknown hosts fail closed. There is no tenants table yet, so no host outside
 * the control hosts and the preview wildcard can resolve to anything. When the
 * custom-domain lookup ships, a resolved, published tenant becomes servable
 * here and these cases keep covering the unresolved host, which stays 404.
 */
describe("unknown hosts", () => {
  it.each([
    "some-random-domain.com",
    "vandenbergroofing.com",
    "northlight.site",
    "evil-northlight.site",
    "evilvercel.app",
  ])("refuses %s with 404, noindex and no-store, and never rewrites", async (unknown) => {
    const res = await middleware(request(unknown, "/"));
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-northlight-slug")).toBeNull();
    expect(res.headers.get("x-northlight-host")).toBeNull();
    const body = await res.text();
    expect(body).toContain("This preview is not available");
    expect(body).not.toContain(unknown);
  });

  it("refuses an unknown host even when the visitor names a tenant", async () => {
    const res = await middleware(
      request("some-random-domain.com", "/", { headers: { "x-northlight-slug": "vandenberg-roofing" } }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-middleware-override-headers")).toBeNull();
  });
});
