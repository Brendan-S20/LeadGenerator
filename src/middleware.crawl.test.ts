import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { middleware } from "./middleware";
import { clearDomainCache } from "@/lib/domains/resolve";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";

/**
 * Issue #26: `/robots.txt`, `/sitemap.xml` and `/opengraph-image` are the
 * product's, served from `src/app/robots.ts`, `src/app/sitemap.ts` and
 * `src/app/opengraph-image.tsx` on the control host only. A tenant host must
 * never reach any of the three: it gets the preview gate's refusal, or with a
 * token (or on a resolved custom domain) a rewrite into the tenant renderer,
 * which keeps its own answer.
 */

const CRAWL_PATHS = ["/robots.txt", "/sitemap.xml", "/opengraph-image"] as const;
const CONTROL_HOSTS = ["customerready.app", "localhost", "lead-generator-abc123-brendan-s20s-projects.vercel.app"];
const TENANT = "vandenberg-roofing.customerready.app";

function request(host: string, path: string, cookie?: string): NextRequest {
  const headers = new Headers({ host });
  if (cookie) headers.set("cookie", cookie);
  return new NextRequest(new URL(`http://${host}${path}`), { headers });
}

const passedThrough = (res: Response) =>
  res.status === 200 && res.headers.get("x-middleware-rewrite") === null && res.headers.get("x-middleware-next") === "1";

const rewrittenPath = (res: Response) => {
  const raw = res.headers.get("x-middleware-rewrite");
  return raw === null ? null : new URL(raw).pathname;
};

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
});

describe("the control host serves its own robots, sitemap and share image", () => {
  it.each(CONTROL_HOSTS)("passes all three through untouched on %s, never into /control", async (host) => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request(host, p));
      expect(passedThrough(res), p).toBe(true);
      expect(res.headers.get("x-northlight-slug"), p).toBeNull();
    }
  });

  it("only the exact image path passes: anything under or beside it is still rewritten into /control", async () => {
    for (const p of ["/opengraph-image/x", "/opengraph-imagex", "/opengraph-image.html", "/twitter-image"]) {
      const res = await middleware(request("customerready.app", p));
      expect(passedThrough(res), p).toBe(false);
      expect(rewrittenPath(res), p).toBe(`/control${p}`);
    }
  });

  it("a vercel.app deployment host marks them noindex, as it does its pages", async () => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request(CONTROL_HOSTS[2] as string, p));
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
    }
  });
});

describe("a tenant preview host never gets the product's robots, sitemap or share image", () => {
  it("without a share token: the gate's 404, noindex and no-store, no rewrite, no pass-through", async () => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request(TENANT, p));
      expect(res.status, p).toBe(404);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
      expect(res.headers.get("Cache-Control"), p).toBe("no-store, private");
      expect(res.headers.get("x-middleware-rewrite"), p).toBeNull();
      expect(res.headers.get("x-middleware-next"), p).toBeNull();
    }
  });

  it("with a share token: rewritten into the tenant renderer, still noindex, never the root route", async () => {
    const token = await mintPreviewToken("vandenberg-roofing");
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request(TENANT, p, `${PREVIEW_COOKIE}=${token}`));
      expect(rewrittenPath(res), p).toBe(`/site${p}`);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
      expect(res.headers.get("x-northlight-slug"), p).toBe("vandenberg-roofing");
    }
  });

  it("the www host only redirects to the apex", async () => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request("www.customerready.app", p));
      expect(res.status, p).toBe(308);
      expect(res.headers.get("location"), p).toBe(`https://customerready.app${p}`);
    }
  });
});

describe("a custom domain never gets the product's robots, sitemap or share image", () => {
  const saved = { ...process.env };

  beforeEach(() => {
    process.env.DATA_BACKEND = "postgres";
    process.env.SUPABASE_URL = "https://proj.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const { p_domain } = JSON.parse(String(init.body)) as { p_domain: string };
        const served: Record<string, string> = { "vandenbergroofing.com": "vandenberg-roofing" };
        return new Response(JSON.stringify(served[p_domain] ?? null), { status: 200 });
      }),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    clearDomainCache();
    for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
    Object.assign(process.env, saved);
  });

  it("a resolved domain: rewritten into the tenant renderer, which answers for the tenant", async () => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request("vandenbergroofing.com", p));
      expect(rewrittenPath(res), p).toBe(`/site${p}`);
      expect(res.headers.get("x-middleware-next"), p).toBeNull();
    }
  });

  it("an unknown domain: the plain refusal", async () => {
    for (const p of CRAWL_PATHS) {
      const res = await middleware(request("unknown-roofer.com", p));
      expect(res.status, p).toBe(404);
      expect(res.headers.get("X-Robots-Tag"), p).toBe("noindex, nofollow");
      expect(res.headers.get("x-middleware-rewrite"), p).toBeNull();
    }
  });
});
