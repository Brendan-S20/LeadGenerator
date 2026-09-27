import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import { config, isControlHost, middleware, tenantSlugFromHost } from "./middleware";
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
    expect(tenantSlugFromHost("vandenberg-roofing.customerready.app")).toBe("vandenberg-roofing");
  });

  it("does not treat a lookalike registrable domain as ours", () => {
    expect(tenantSlugFromHost("evil-customerready.app")).toBeNull();
    expect(tenantSlugFromHost("customerready.app.attacker.com")).toBeNull();
    expect(tenantSlugFromHost("notcustomerready.app")).toBeNull();
  });

  it("refuses a nested label rather than guessing which part is the tenant", () => {
    expect(tenantSlugFromHost("a.b.customerready.app")).toBe("");
    expect(tenantSlugFromHost(".customerready.app")).toBe("");
  });

  it("leaves the apex to custom domain lookup", () => {
    expect(tenantSlugFromHost("customerready.app")).toBeNull();
  });
});

describe("preview host gate", () => {
  const host = "vandenberg-roofing.customerready.app";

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
    const res = await middleware(request("a.b.customerready.app", "/"));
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
    const res = await middleware(request("app.customerready.app", "/"));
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
    expect(isControlHost("app.customerready.app")).toBe(true);
    expect(isControlHost("localhost")).toBe(true);
    expect(isControlHost("lead-generator-git-main-brendan-s20s-projects.vercel.app")).toBe(true);
    // Suffix match is on the dot, so a lookalike registrable domain misses.
    expect(isControlHost("evilvercel.app")).toBe(false);
    expect(isControlHost("vercel.app.attacker.com")).toBe(false);
    expect(isControlHost("vandenbergroofing.com")).toBe(false);
    expect(isControlHost("vandenberg-roofing.customerready.app")).toBe(false);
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
    "customerready.app",
    "evil-customerready.app",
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

/**
 * `/_media/<tenant media id>/<width>.<format>`, the served stock variants
 * (INV-29 S2, ADR-0020 decision 5). The matcher does not exclude the path,
 * so it passes the same preview gate as a page and is rewritten into the
 * same `/site` tree; the control host and unknown hosts refuse it.
 */
describe("/_media behind the preview gate", () => {
  const host = "vandenberg-roofing.customerready.app";
  const path = "/_media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/1280.webp";

  it("the matcher covers /_media: it is not in the excluded list", () => {
    const [pattern] = config.matcher;
    const matcher = new RegExp(`^${pattern}$`);
    expect(matcher.test(path)).toBe(true);
    expect(matcher.test("/_next/static/chunk.js")).toBe(false);
  });

  it("refuses /_media on a preview host without the cookie: 404, noindex, no-store, no rewrite", async () => {
    const res = await middleware(request(host, path));
    expect(res.status).toBe(404);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(await res.text()).toContain("This preview is not available");
  });

  it("refuses /_media with another tenant's cookie", async () => {
    const token = await mintPreviewToken("alpha-plumbing");
    const res = await middleware(request(host, path, { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("admits /_media on the tenant's cookie into /site/_media with the slug header, noindex and no-store", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(host, path, { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname).toBe(`/site${path}`);
    expect(res.headers.get("x-middleware-request-x-northlight-slug")).toBe("vandenberg-roofing");
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    expect(res.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it.each(["app.customerready.app", "localhost", "lead-generator-abc123-brendan-s20s-projects.vercel.app"])(
    "refuses /_media on the control host %s, never rewriting it into /control",
    async (control) => {
      const token = await mintPreviewToken("vandenberg-roofing");
      for (const p of [path, "/_media", "/_media/"]) {
        const res = await middleware(request(control, p, { cookie: `${PREVIEW_COOKIE}=${token}` }));
        expect(res.status, p).toBe(404);
        expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
        expect(res.headers.get("Cache-Control"), p).toBe("no-store, private");
        expect(res.headers.get("x-middleware-rewrite"), p).toBeNull();
      }
      // A control path that merely starts with the letters is not caught.
      const other = await middleware(request(control, "/_mediakit"));
      expect(other.headers.get("x-middleware-rewrite")).toContain("/control/_mediakit");
    },
  );

  it("refuses /_media on an unknown host even with a valid cookie for a tenant", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(
      request("vandenbergroofing.com", path, { cookie: `${PREVIEW_COOKIE}=${token}`, headers: { "x-northlight-slug": "vandenberg-roofing" } }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });
});
