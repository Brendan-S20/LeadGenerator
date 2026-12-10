import { readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, it, expect, beforeAll } from "vitest";
import { NextRequest } from "next/server";
import {
  config,
  FONT_PATH_PREFIX,
  ICON_PATH_PREFIX,
  isControlHost,
  isControlPublicAsset,
  isFontFilePath,
  isIconFilePath,
  isSameHostPath,
  isAccountPath,
  isSamplePagePath,
  isWwwRootHost,
  middleware,
  tenantSlugFromHost,
} from "./middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { FONT_ROUTE } from "@/lib/design/fonts/faces";
import { FONT_FILES } from "@/lib/design/fonts/manifest";
import { FAVICON_ROUTE, faviconForPath, faviconPath } from "@/lib/design/favicon";
import { THEME_IDS } from "@/lib/design/themes";
import { ACCENTS, resolvePresentation } from "@/lib/design/variation";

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

  it("never parses the apex as a tenant: it is the control host (docs/12)", () => {
    expect(tenantSlugFromHost("customerready.app")).toBeNull();
    // With CONTROL_DOMAIN equal to TENANT_ROOT_DOMAIN (production), the apex
    // is decided as the control host before any tenant parse.
    expect(isControlHost("customerready.app")).toBe(true);
  });

  it("never parses www on the root as a tenant named www", () => {
    expect(tenantSlugFromHost("www.customerready.app")).toBe("");
    expect(isWwwRootHost("www.customerready.app")).toBe(true);
    expect(isWwwRootHost("customerready.app")).toBe(false);
    expect(isWwwRootHost("www.vandenbergroofing.com")).toBe(false);
    expect(isWwwRootHost("www-customerready.app")).toBe(false);
    expect(isControlHost("www.customerready.app")).toBe(false);
  });
});

/**
 * `www.<root>` behind Vercel's own 308 (docs/12): defense in depth, so a
 * dropped or mistyped domain setting never serves a tenant named www. The
 * redirect target is the configured root, never the Host header.
 */
describe("www on the tenant root", () => {
  const www = "www.customerready.app";

  it("redirects to the apex with the same path and query, 308, and nothing else", async () => {
    const res = await middleware(request(www, "/claim/vandenberg-roofing?from=mail"));
    expect(res.status).toBe(308);
    expect(res.headers.get("location")).toBe("https://customerready.app/claim/vandenberg-roofing?from=mail");
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(res.headers.get("x-northlight-slug")).toBeNull();
    expect(res.headers.get("x-northlight-host")).toBeNull();
    expect(res.headers.getSetCookie()).toEqual([]);
  });

  it("a share token minted for a slug named www admits nothing: the redirect wins, the token is not consumed into a cookie", async () => {
    const token = await mintPreviewToken("www");
    for (const init of [{}, { cookie: `${PREVIEW_COOKIE}=${token}` }]) {
      const res = await middleware(request(www, `/?k=${token}`, init));
      expect(res.status).toBe(308);
      expect(new URL(res.headers.get("location") ?? "").host).toBe("customerready.app");
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
      expect(res.headers.getSetCookie()).toEqual([]);
    }
  });

  it("every path redirects, fonts, icons, /_media and /favicon.ico included", async () => {
    for (const p of ["/", "/ops", "/_media/x/640.webp", "/_fonts/x.woff2", "/_icon/v1/ironwood-ember-VR.svg", "/favicon.ico"]) {
      const res = await middleware(request(www, p));
      expect(res.status, p).toBe(308);
      expect(res.headers.get("location"), p).toBe(`https://customerready.app${p}`);
    }
  });

  it("a path shaped like another host stays a path on the apex", async () => {
    for (const p of ["//evil.example/x", "/\\evil.example/x"]) {
      const res = await middleware(request(www, p));
      expect(res.status, p).toBe(308);
      expect(new URL(res.headers.get("location") ?? "").host, p).toBe("customerready.app");
    }
  });

  it("the Host header cannot steer the target: a port on www still lands on the configured apex", async () => {
    const res = await middleware(request("www.customerready.app:8443", "/"));
    expect(res.headers.get("location")).toBe("https://customerready.app/");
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
  it("rewrites the control host, the bare domain, into the control segment with no preview headers", async () => {
    const res = await middleware(request("customerready.app", "/"));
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
    expect(isControlHost("customerready.app")).toBe(true);
    // The retired `app.` host is not a control host; it is only a tenant label.
    expect(isControlHost("app.customerready.app")).toBe(false);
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
describe("/_checkout (issue #177), like /_cart: tenant hosts only, refused on the control host", () => {
  it("refuses /_checkout on the control host, never rewriting it into /control", async () => {
    const res = await middleware(request("customerready.app", "/_checkout"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("refuses /_checkout on a preview host without the cookie, and admits it on the tenant's cookie into /site/_checkout", async () => {
    const host = "vandenberg-roofing.customerready.app";
    expect((await middleware(request(host, "/_checkout"))).status).toBe(404);
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(host, "/_checkout", { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname).toBe("/site/_checkout");
    expect(res.headers.get("x-middleware-request-x-northlight-slug")).toBe("vandenberg-roofing");
  });
});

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

  it.each(["customerready.app", "localhost", "lead-generator-abc123-brendan-s20s-projects.vercel.app"])(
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

/**
 * `public/` files on the control host (sprint 2026-09-27-ff). The rewrite into
 * `/control` used to swallow `/brand/*.webp`, `/marketing/*.webp` and icons, so
 * they 404ed. They now pass through, on the control host only, and only from a
 * `public/` location. Everything the gate protected stays protected: `/_media`
 * is refused on the control host, tenant pages still need the share token, a
 * tenant host `/_media` still goes through its own gate, and an extension alone
 * never lets a control-host request skip the rewrite.
 */
describe("control host public assets", () => {
  const CONTROL_HOSTS = ["customerready.app", "localhost", "lead-generator-abc123-brendan-s20s-projects.vercel.app"];
  const tenant = "vandenberg-roofing.customerready.app";
  const passedThrough = (res: Response) =>
    res.status === 200 && res.headers.get("x-middleware-rewrite") === null && res.headers.get("x-middleware-next") === "1";

  it.each(CONTROL_HOSTS)("serves /brand/customerready-logo.webp on %s as it is, never rewritten into /control", async (control) => {
    const res = await middleware(request(control, "/brand/customerready-logo.webp"));
    expect(passedThrough(res)).toBe(true);
    expect(res.headers.get("x-northlight-slug")).toBeNull();
  });

  it("every file in public/ passes through on the control host, so a new asset folder cannot quietly 404", () => {
    const root = join(process.cwd(), "public");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else files.push(`/${relative(root, full).split(sep).join("/")}`);
      }
    };
    walk(root);
    expect(files).toContain("/brand/customerready-logo.webp");
    for (const f of files) expect(isControlPublicAsset(f), f).toBe(true);
  });

  it("passes the listed extensions, root-level files and the marketing shots", async () => {
    for (const p of [
      "/marketing/product-desktop.webp",
      "/brand/customerready-mark.png",
      "/brand/a.jpg",
      "/brand/a.JPEG",
      "/brand/a.avif",
      "/brand/a.svg",
      "/brand/a.gif",
      "/brand/a.woff",
      "/brand/a.woff2",
      "/robots.txt",
      "/sitemap.xml",
      "/apple-touch-icon.png",
      "/icon.ico",
    ]) {
      expect(passedThrough(await middleware(request("customerready.app", p))), p).toBe(true);
    }
  });

  it("marks a pass-through on a vercel.app deployment host noindex, as its pages are", async () => {
    const res = await middleware(request(CONTROL_HOSTS[2] as string, "/marketing/product-phone.webp"));
    expect(passedThrough(res)).toBe(true);
    expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
  });

  it("still rewrites control routes whose last segment carries an extension: the operator site-media route", async () => {
    const p = "/ops/prospects/vandenberg-roofing/site-media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/640.webp";
    const res = await middleware(request("customerready.app", p));
    expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname).toBe(`/control${p}`);
  });

  it("never lets a control-host request reach the tenant renderer or any non-public path by its extension", async () => {
    for (const p of [
      "/site/logo.png",
      "/site/_media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/640.webp",
      "/control/x.png",
      "/ops/x.png",
      "/claim/x.svg",
      "/brand",
      "/brand/",
      "/brand/logo.webp.html",
      "/brand/logo.php",
      "/brand/%2E%2E/site/x.png",
      "/brand/..%2Fsite%2Fx.png",
      "//brand/x.png",
      "/.hidden.png",
    ]) {
      const res = await middleware(request("customerready.app", p, { headers: { "x-northlight-slug": "vandenberg-roofing" } }));
      expect(passedThrough(res), p).toBe(false);
      expect(res.headers.get("x-middleware-rewrite") ?? "", p).toContain("/control/");
    }
  });

  it.each(CONTROL_HOSTS)("still refuses /_media on %s, whatever its extension", async (control) => {
    for (const p of ["/_media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/640.webp", "/_media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/1280.avif", "/_media/x.png"]) {
      expect(isControlPublicAsset(p), p).toBe(false);
      const res = await middleware(request(control, p));
      expect(res.status, p).toBe(404);
      expect(res.headers.get("x-middleware-rewrite"), p).toBeNull();
      expect(res.headers.get("x-middleware-next"), p).toBeNull();
      expect(res.headers.get("Cache-Control"), p).toBe("no-store, private");
    }
  });

  it("a tenant host page, or a tenant host public-looking asset, without a token is still the 404", async () => {
    for (const p of ["/", "/roof-repair", "/brand/customerready-logo.webp", "/marketing/product-desktop.webp", "/robots.txt", "/logo.png"]) {
      const res = await middleware(request(tenant, p));
      expect(res.status, p).toBe(404);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
      expect(res.headers.get("x-middleware-rewrite"), p).toBeNull();
      expect(res.headers.get("x-middleware-next"), p).toBeNull();
    }
  });

  it("a tenant host /_media path still goes through its own gate: refused without the cookie, rewritten into /site with it", async () => {
    const p = "/_media/3f2c1d0e-9b8a-4c7d-8e6f-5a4b3c2d1e0f/640.webp";
    const refused = await middleware(request(tenant, p));
    expect(refused.status).toBe(404);
    expect(refused.headers.get("x-middleware-next")).toBeNull();
    const token = await mintPreviewToken("vandenberg-roofing");
    const admitted = await middleware(request(tenant, p, { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(new URL(admitted.headers.get("x-middleware-rewrite") ?? "").pathname).toBe(`/site${p}`);
    expect(admitted.headers.get("Cache-Control")).toBe("no-store, private");
  });

  it("an unknown host gets no pass-through for a public-looking path", async () => {
    const res = await middleware(request("vandenbergroofing.com", "/brand/customerready-logo.webp"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-next")).toBeNull();
  });
});

/**
 * INV-30 B3: `/_fonts/<hash>.woff2` from the page's own origin on every host,
 * before the preview gate, with no token, no rewrite and no tenant header, and
 * nothing else under `/_fonts` ever reaching the renderer or the control plane.
 */
describe("/_fonts on every host (INV-30 B3)", () => {
  const tenant = "vandenberg-roofing.customerready.app";
  const HOSTS: Array<[string, string]> = [
    ["the control domain", "customerready.app"],
    ["localhost", "localhost"],
    ["a vercel.app deployment host", "lead-generator-abc123-brendan-s20s-projects.vercel.app"],
    ["a tenant preview host with no share token", tenant],
    ["a custom domain", "vandenbergroofing.com"],
    ["a nested tenant-root host", "a.b.customerready.app"],
    ["the retired app. host, now only an unminted tenant label", "app.customerready.app"],
  ];
  const good = `/_fonts/${FONT_FILES[0]!.sha256}.woff2`;

  function expectPassThrough(res: Response, label: string): void {
    expect(res.status, label).toBe(200);
    expect(res.headers.get("x-middleware-next"), label).toBe("1");
    expect(res.headers.get("x-middleware-rewrite"), label).toBeNull();
    expect(res.headers.get("x-northlight-slug"), label).toBeNull();
    expect(res.headers.get("x-northlight-host"), label).toBeNull();
    // None of the preview's no-store: it would defeat the immutable cache,
    // and a font is the same bytes for every tenant.
    expect(res.headers.get("Cache-Control"), label).toBeNull();
    expect(res.headers.getSetCookie(), label).toEqual([]);
  }

  function expectRefused(res: Response, label: string): void {
    expect(res.status, label).toBe(404);
    expect(res.headers.get("x-middleware-next"), label).toBeNull();
    expect(res.headers.get("x-middleware-rewrite"), label).toBeNull();
    expect(res.headers.get("X-Robots-Tag"), label).toBe("noindex, nofollow");
  }

  it("uses the renderer's own font path", () => {
    expect(`${FONT_PATH_PREFIX}/`).toBe(FONT_ROUTE);
  });

  it("the matcher covers /_fonts", () => {
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test(good)).toBe(true);
  });

  it.each(HOSTS)("passes a font file through untouched on %s", async (_label, host) => {
    expectPassThrough(await middleware(request(host, good)), host);
  });

  it("passes every manifest file on a tenant preview host with no token", async () => {
    for (const f of FONT_FILES) expectPassThrough(await middleware(request(tenant, `/_fonts/${f.sha256}.woff2`)), f.path);
  });

  it("passes on a tenant host whatever cookie is presented, and never clears or sets the preview cookie", async () => {
    const other = await mintPreviewToken("alpha-plumbing");
    expectPassThrough(await middleware(request(tenant, good, { cookie: `${PREVIEW_COOKIE}=${other}` })), "foreign cookie");
    expectPassThrough(await middleware(request(tenant, good, { cookie: `${PREVIEW_COOKIE}=garbage` })), "bad cookie");
  });

  it("does not treat a share token on a font URL as a claim: no redirect, no cookie", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    expectPassThrough(await middleware(request(tenant, `${good}?k=${token}`)), "valid token");
    expectPassThrough(await middleware(request(tenant, `${good}?k=1.abc.AAAA`)), "bad token");
  });

  it.each(HOSTS)("refuses every other /_fonts path on %s", async (_label, host) => {
    const hash = FONT_FILES[0]!.sha256;
    for (const p of [
      "/_fonts",
      "/_fonts/",
      `/_fonts/${hash.toUpperCase()}.woff2`,
      `/_fonts/${hash}.woff`,
      `/_fonts/${hash}.woff2/`,
      `/_fonts/${hash}.woff2/x`,
      `/_fonts/${hash.slice(1)}.woff2`,
      `/_fonts/x/${hash}.woff2`,
      "/_fonts/manifest.ts",
      "/_fonts/archivo/OFL.txt",
      "/_fonts/..%2Fsite%2Findex",
      `/_fonts/${hash}%2Ewoff2`,
    ]) {
      expectRefused(await middleware(request(host, p)), `${host} ${p}`);
    }
  });

  it("a bad hash on a tenant host is refused even with the tenant's own cookie, never rewritten into /site", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(tenant, "/_fonts/deadbeef.woff2", { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expectRefused(res, "own cookie");
  });

  it("shape check: only /_fonts/<64 lowercase hex>.woff2", () => {
    expect(isFontFilePath(good)).toBe(true);
    expect(isFontFilePath(`${good}?x=1`)).toBe(false);
    expect(isFontFilePath(good.replace("/_fonts/", "/_media/"))).toBe(false);
    expect(isFontFilePath(`/site${good}`)).toBe(false);
  });

  it("pages on those hosts are unchanged: the tenant page still needs its token, the custom domain is still refused", async () => {
    expectRefused(await middleware(request(tenant, "/")), "tenant page");
    expectRefused(await middleware(request("vandenbergroofing.com", "/")), "custom domain page");
  });
});

/**
 * Security review 2026-09-28, L2. `next.config.ts` headers match the path
 * before the middleware's rewrite, so its `/control/ops` rule never matched.
 * The floor now lives here, on the browser path and the control host only.
 */
describe("operator console headers on the control host (L2)", () => {
  const CONTROL = ["customerready.app", "localhost", "lead-generator-abc123-brendan-s20s-projects.vercel.app"];

  it.each(CONTROL)("every /ops path on %s is noindex and no-store", async (host) => {
    for (const p of ["/ops", "/ops/enter", "/ops/prospects", "/ops/prospects/vandenberg-roofing/site", "/ops/uploads/x/y"]) {
      const res = await middleware(request(host, p));
      expect(res.headers.get("x-middleware-rewrite") ?? "", p).toContain(`/control${p}`);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
      expect(res.headers.get("Cache-Control"), p).toBe("no-store, private");
    }
  });

  // Issue #195: the page a GET asked for, handed to requireOperator for the
  // sign-in screen's link. Next carries an overridden request header to the
  // app as `x-middleware-request-<name>`.
  const RETURN = "x-middleware-request-x-cr-ops-return";

  it("a GET or HEAD of an /ops path carries the page asked for to the app (#195)", async () => {
    for (const [p, want] of [
      ["/ops", "/ops"],
      ["/ops/businesses", "/ops/businesses"],
      ["/ops/work?filter=open", "/ops/work?filter=open"],
      ["/ops/enter", "/ops"],
      ["/ops/a%20b", "/ops"],
      ["/ops/work?x=%zz", "/ops/work"],
    ] as const) {
      for (const method of ["GET", "HEAD"]) {
        const res = await middleware(new NextRequest(new URL(`http://localhost${p}`), { method, headers: { host: "localhost" } }));
        expect(res.headers.get(RETURN), `${method} ${p}`).toBe(want);
      }
    }
  });

  it("any other method carries no return path, so a signed-out POST keeps the 404 (#195)", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      const res = await middleware(
        new NextRequest(new URL("http://localhost/ops/businesses"), { method, headers: { host: "localhost", "x-cr-ops-return": "/ops" } }),
      );
      expect(res.headers.get("x-middleware-rewrite") ?? "", method).toContain("/control/ops/businesses");
      expect(res.headers.get(RETURN), method).toBeNull();
      expect(res.headers.get("x-middleware-override-headers") ?? "", method).not.toContain("x-cr-ops-return");
    }
  });

  it("a client-sent return header is replaced, never passed through (#195)", async () => {
    const res = await middleware(request("localhost", "/ops/businesses", { headers: { "x-cr-ops-return": "//evil.example" } }));
    expect(res.headers.get(RETURN)).toBe("/ops/businesses");
  });

  it("a non-ops control path carries no return header (#195)", async () => {
    const res = await middleware(request("localhost", "/claim", { headers: { "x-cr-ops-return": "/ops" } }));
    expect(res.headers.get(RETURN)).toBeNull();
  });

  it("a path that only starts with the letters is not the console", async () => {
    const res = await middleware(request("localhost", "/opsx"));
    expect(res.headers.get("Cache-Control")).toBeNull();
    expect(res.headers.get("X-Robots-Tag")).toBeNull();
  });

  it("the front house on the control domain stays indexable and cacheable as before", async () => {
    for (const p of ["/", "/claim"]) {
      const res = await middleware(request("customerready.app", p));
      expect(res.headers.get("X-Robots-Tag"), p).toBeNull();
      expect(res.headers.get("Cache-Control"), p).toBeNull();
    }
  });
});

/**
 * Security review 2026-09-28, L4. The preview redirect's Location is a path on
 * the host the request arrived on, or the request is refused with no cookie.
 */
describe("preview redirect stays on its host (L4)", () => {
  const host = "vandenberg-roofing.customerready.app";

  it("accepts only a single leading slash", () => {
    for (const ok of ["/", "/roof-repair", "/a/b?x=1", "/a//b", "/a\\b"]) expect(isSameHostPath(ok), ok).toBe(true);
    for (const bad of ["", "//evil.example/", "/\\evil.example/", "\\\\evil.example", "https://evil.example/", "evil.example", "/\t/evil.example", "/\n/evil.example", "javascript:alert(1)"]) {
      expect(isSameHostPath(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it.each(["//evil.example/", "/\\evil.example/", "//evil.example/roof-repair"])(
    "refuses a valid token on %s instead of redirecting off host, and sets no cookie",
    async (path) => {
      const token = await mintPreviewToken("vandenberg-roofing");
      const res = await middleware(request(host, `${path}?k=${token}`));
      expect(res.status).toBe(404);
      expect(res.headers.get("location")).toBeNull();
      expect(res.cookies.get(PREVIEW_COOKIE)).toBeUndefined();
    },
  );

  it("a normal path with a valid token still redirects on the same host", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    const res = await middleware(request(host, `/roof-repair?k=${token}&utm=1`));
    expect(res.status).toBe(307);
    const location = new URL(res.headers.get("location") ?? "");
    expect(location.host).toBe(host);
    expect(location.pathname).toBe("/roof-repair");
    expect(location.search).toBe("?utm=1");
  });
});

/**
 * BACKLOG 10c: the tenant favicon, `/_icon/v1/<theme>-<accent>-<initials>.svg`,
 * on every host before the preview gate, the `/_fonts` posture; and the
 * product's `/favicon.ico` on the control host only.
 */
describe("/_icon on every host, /favicon.ico on the control host only (10c)", () => {
  const tenant = "vandenberg-roofing.customerready.app";
  const HOSTS: Array<[string, string]> = [
    ["the control domain", "customerready.app"],
    ["localhost", "localhost"],
    ["a vercel.app deployment host", "lead-generator-abc123-brendan-s20s-projects.vercel.app"],
    ["a tenant preview host with no share token", tenant],
    ["a custom domain", "vandenbergroofing.com"],
    ["a nested tenant-root host", "a.b.customerready.app"],
    ["the retired app. host, now only an unminted tenant label", "app.customerready.app"],
  ];
  const good = "/_icon/v1/ironwood-ember-VR.svg";

  function expectPassThrough(res: Response, label: string): void {
    expect(res.status, label).toBe(200);
    expect(res.headers.get("x-middleware-next"), label).toBe("1");
    expect(res.headers.get("x-middleware-rewrite"), label).toBeNull();
    expect(res.headers.get("x-northlight-slug"), label).toBeNull();
    expect(res.headers.get("x-northlight-host"), label).toBeNull();
    expect(res.headers.get("Cache-Control"), label).toBeNull();
    expect(res.headers.getSetCookie(), label).toEqual([]);
  }

  function expectRefused(res: Response, label: string): void {
    expect(res.status, label).toBe(404);
    expect(res.headers.get("x-middleware-next"), label).toBeNull();
    expect(res.headers.get("x-middleware-rewrite"), label).toBeNull();
    expect(res.headers.get("X-Robots-Tag"), label).toBe("noindex, nofollow");
  }

  it("uses the renderer's own icon path, and the matcher covers /_icon and /favicon.ico", () => {
    expect(ICON_PATH_PREFIX).toBe(FAVICON_ROUTE);
    const re = new RegExp(`^${config.matcher[0]}$`);
    expect(re.test(good)).toBe(true);
    expect(re.test("/favicon.ico")).toBe(true);
  });

  it("passes every icon the renderer can link: every theme, every accent", () => {
    for (const theme of THEME_IDS) {
      for (const option of ACCENTS[theme].options) {
        const path = faviconPath(resolvePresentation(theme, { theme, accent: option.id }), "Vandenberg Roofing");
        expect(isIconFilePath(path), path).toBe(true);
        expect(faviconForPath(path), path).not.toBeNull();
      }
    }
  });

  it.each(HOSTS)("passes an icon through untouched on %s", async (_label, host) => {
    expectPassThrough(await middleware(request(host, good)), host);
    expectPassThrough(await middleware(request(host, "/_icon/v1/harbor-slate-.svg")), `${host} no initials`);
  });

  it("does not treat a share token on an icon URL as a claim, and ignores any cookie", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    expectPassThrough(await middleware(request(tenant, `${good}?k=${token}`)), "valid token");
    expectPassThrough(await middleware(request(tenant, good, { cookie: `${PREVIEW_COOKIE}=garbage` })), "bad cookie");
  });

  const BAD = [
    "/_icon",
    "/_icon/",
    "/_icon/v1",
    "/_icon/v2/ironwood-ember-VR.svg",
    "/_icon/v1/ironwood-ember-vr.svg",
    "/_icon/v1/ironwood-ember-VRX.svg",
    "/_icon/v1/ironwood-ember-VR.png",
    "/_icon/v1/ironwood-ember-VR.svg/",
    "/_icon/v1/ironwood-ember-VR.svg/x",
    "/_icon/v1/x/ironwood-ember-VR.svg",
    "/_icon/v1/Ironwood-ember-VR.svg",
    "/_icon/v1/..%2Fsite%2Findex",
    "/_icon/v1/ironwood-ember-VR%2Esvg",
  ];

  it.each(HOSTS)("refuses every other /_icon path on %s", async (_label, host) => {
    for (const p of BAD) expectRefused(await middleware(request(host, p)), `${host} ${p}`);
  });

  it("never refuses a path the route would answer (the two shapes agree)", () => {
    for (const p of [...BAD, good, "/_icon/v1/nosuchtheme-ember-VR.svg", "/_icon/v1/ironwood-retired-AB.svg"]) {
      if (faviconForPath(p) !== null) expect(isIconFilePath(p), p).toBe(true);
    }
  });

  it("a bad icon path on a tenant host is refused even with the tenant's own cookie, never rewritten into /site", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    expectRefused(await middleware(request(tenant, "/_icon/v1/nope.svg", { cookie: `${PREVIEW_COOKIE}=${token}` })), "own cookie");
  });

  it("/favicon.ico serves the product icon on the control host, untouched and unrewritten", async () => {
    for (const host of ["customerready.app", "localhost"]) {
      const res = await middleware(request(host, "/favicon.ico"));
      expect(res.headers.get("x-middleware-next"), host).toBe("1");
      expect(res.headers.get("x-middleware-rewrite"), host).toBeNull();
    }
  });

  it("/favicon.ico is refused on every tenant, custom and unknown host, even with the tenant's own cookie", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    expectRefused(await middleware(request(tenant, "/favicon.ico", { cookie: `${PREVIEW_COOKIE}=${token}` })), "own cookie");
    for (const host of [tenant, "vandenbergroofing.com", "a.b.customerready.app", "app.customerready.app"]) {
      expectRefused(await middleware(request(host, "/favicon.ico")), host);
    }
  });
});

/**
 * Sample sites, docs/03 INV-10, ruling 2026-09-29 (sprint kk), SG5: served on
 * the control host at `/samples/<slug>` and nowhere else, noindex by header on
 * every sample page (the route sets it too; this is the floor), the gallery
 * itself left indexable.
 */
describe("/samples on the control host (SG5)", () => {
  const hosts = ["customerready.app", "localhost"];

  it.each(hosts)("rewrites /samples and /samples/<slug>/<page> into /control on %s", async (host) => {
    for (const p of ["/samples", "/samples/kettlebrook-roofing", "/samples/kettlebrook-roofing/roof-repair"]) {
      const res = await middleware(request(host, p));
      expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname, p).toBe(`/control${p}`);
    }
  });

  it.each(hosts)("a sample page carries X-Robots-Tag noindex, nofollow on %s; the gallery does not", async (host) => {
    for (const p of ["/samples/kettlebrook-roofing", "/samples/kettlebrook-roofing/contact"]) {
      expect((await middleware(request(host, p))).headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
    }
    expect((await middleware(request(host, "/samples"))).headers.get("X-Robots-Tag")).toBeNull();
  });

  it("never reaches the sample route from a tenant host: it is that tenant's own gated 404", async () => {
    for (const p of ["/samples", "/samples/kettlebrook-roofing"]) {
      const res = await middleware(request("kettlebrook-roofing.customerready.app", p));
      expect(res.status, p).toBe(404);
      expect(res.headers.get("x-middleware-rewrite") ?? "", p).not.toContain("/control/");
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
    }
  });

  it("an unknown custom domain gets the refusal, not a sample", async () => {
    const res = await middleware(request("example-roofer.com", "/samples/kettlebrook-roofing"));
    expect(res.status).toBe(404);
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
  });

  it("isSamplePagePath matches a sample page and not the gallery or a lookalike", () => {
    expect(isSamplePagePath("/samples/x")).toBe(true);
    expect(isSamplePagePath("/samples/x/y")).toBe(true);
    expect(isSamplePagePath("/samples")).toBe(false);
    expect(isSamplePagePath("/samples/")).toBe(false);
    expect(isSamplePagePath("/samplesx/y")).toBe(false);
  });
});

/** Issue #556: /account is noindex by header on the control host; robots.txt keeps its disallow. */
describe("/account noindex on the control host (#556)", () => {
  it.each(["customerready.app", "localhost"])("/account and its subpages carry X-Robots-Tag noindex, nofollow on %s", async (host) => {
    for (const p of ["/account", "/account/billing", "/account/portal"]) {
      const res = await middleware(request(host, p));
      expect(new URL(res.headers.get("x-middleware-rewrite") ?? "").pathname, p).toBe(`/control${p}`);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
    }
  });

  it("the home page and /start do not", async () => {
    for (const p of ["/", "/start"]) {
      expect((await middleware(request("customerready.app", p))).headers.get("X-Robots-Tag"), p).toBeNull();
    }
  });

  it("isAccountPath matches /account and below, not a lookalike", () => {
    expect(isAccountPath("/account")).toBe(true);
    expect(isAccountPath("/account/billing")).toBe(true);
    expect(isAccountPath("/accounts")).toBe(false);
    expect(isAccountPath("/accountx/y")).toBe(false);
    expect(isAccountPath("/")).toBe(false);
  });
});

/**
 * Issue #20: Vercel Web Analytics loads `/_vercel/insights/script.js` and posts
 * to `/_vercel/insights/view`. The middleware must not rewrite or refuse them,
 * and excluding `_vercel` must not drop any path the middleware decides.
 */
describe("matcher and /_vercel", () => {
  const re = new RegExp(`^${config.matcher[0]}$`);

  it("does not match the Web Analytics paths", () => {
    expect(re.test("/_vercel/insights/script.js")).toBe(false);
    expect(re.test("/_vercel/insights/view")).toBe(false);
  });

  it("still matches /_media, /_fonts, /_icon and /favicon.ico", () => {
    expect(re.test("/_media/abc/640.webp")).toBe(true);
    expect(re.test(`/_fonts/${"a".repeat(64)}.woff2`)).toBe(true);
    expect(re.test("/_icon/v1/harbor-blue-VR.svg")).toBe(true);
    expect(re.test("/favicon.ico")).toBe(true);
  });
});

/**
 * Issue #274: `/` and `/start` are static, so `?sent=1` is a middleware rewrite
 * to a private variant folder and the folder itself is never a public URL.
 */
describe("static home and /start: the ?sent=1 variants", () => {
  it("rewrites /?sent=1 and /start?sent=1 on the control host to their variants, and only those", async () => {
    expect((await middleware(request("customerready.app", "/?sent=1"))).headers.get("x-middleware-rewrite")).toContain("/control/_v/home-sent");
    expect((await middleware(request("customerready.app", "/start?sent=1"))).headers.get("x-middleware-rewrite")).toContain("/control/_v/start-sent");
    for (const path of ["/", "/start", "/?sent=0", "/start?site=alpha-roofing", "/privacy?sent=1", "/start/x?sent=1"]) {
      expect((await middleware(request("customerready.app", path))).headers.get("x-middleware-rewrite") ?? "").not.toContain("/_v/");
    }
  });

  it("a browser asking for the variant folder directly is refused, on the control host", async () => {
    for (const path of ["/_v/home-sent", "/_v/start-sent", "/_v"]) {
      const res = await middleware(request("customerready.app", path));
      expect(res.status).toBe(404);
      expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    }
  });

  it("a tenant host's ?sent=1 is not rewritten to a control variant", async () => {
    const res = await middleware(request("alpha-roofing.customerready.app", "/start?sent=1"));
    expect(res.headers.get("x-middleware-rewrite") ?? "").not.toContain("/control");
  });
});
