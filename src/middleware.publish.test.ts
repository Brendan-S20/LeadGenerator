import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER, middleware } from "@/middleware";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { clearPublishedCache } from "@/lib/domains/published";
import { clearDomainCache } from "@/lib/domains/resolve";
import { SURFACE_HEADER } from "@/app/_lib/leads/contract";

/**
 * ADR-0034: a published tenant's own subdomain serves with no share token,
 * and an unpublished one keeps today's gate exactly (`middleware.test.ts`
 * runs in files mode, where the lookup never fires, and is unchanged).
 * `resolve_published_tenant` is stubbed at fetch.
 */

const SECRET = "0123456789abcdef0123456789abcdef";
const saved = { ...process.env };
let published: Record<string, "live" | "test" | null> = {};
let calls: string[] = [];

function request(host: string, path = "/", headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host, ...headers }) });
}

function expectRefused(res: Response) {
  expect(res.status).toBe(404);
  expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  expect(res.headers.get("cache-control")).toBe("no-store, private");
  expect(res.headers.get("x-middleware-rewrite")).toBeNull();
}

beforeAll(() => {
  process.env.PREVIEW_SHARE_SECRET = SECRET;
});

beforeEach(() => {
  process.env.DATA_BACKEND = "postgres";
  process.env.SUPABASE_URL = "https://proj.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  published = { "alpha-roofing": "live", "test-roofing": "test" };
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as { p_slug?: string; p_domain?: string };
      if (url.endsWith("/rpc/resolve_published_tenant")) {
        calls.push(body.p_slug ?? "");
        return new Response(JSON.stringify(published[body.p_slug ?? ""] ?? null), { status: 200 });
      }
      return new Response("null", { status: 200 });
    }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearPublishedCache();
  clearDomainCache();
  for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
  Object.assign(process.env, saved);
  process.env.PREVIEW_SHARE_SECRET = SECRET;
});

describe("a published subdomain (ADR-0034)", () => {
  it("serves with no share token: rewritten to the renderer, marked published, no preview headers", async () => {
    const res = await middleware(request("alpha-roofing.customerready.app", "/services"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/services");
    expect(res.headers.get("x-northlight-slug")).toBe("alpha-roofing");
    expect(res.headers.get(`x-middleware-request-${INDEXABLE_HEADER}`)).toBe("1");
    // The renderer decides robots and caching; the middleware adds no preview header.
    expect(res.headers.get("x-robots-tag")).toBeNull();
    // The public surface (LL2-S2). It turns no form on: LEAD_CAPTURE_LIVE is
    // read first (`inert-today.test.ts`, section 2), so publishing is still
    // not ADR-0028's step.
    expect(res.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("public");
    expect(calls).toEqual(["alpha-roofing"]);
  });

  it("the owner's review link (view=publish) takes the share-token gate, not the public page", async () => {
    const token = await mintPreviewToken("alpha-roofing");
    const res = await middleware(request("alpha-roofing.customerready.app", `/?k=${token}&view=publish`));
    expect(res.status).toBe(307);
    expect(res.headers.get("location")).toContain("view=publish");
    const bare = await middleware(request("alpha-roofing.customerready.app", "/?view=publish"));
    expectRefused(bare);
  });

  it("a visitor cannot name the published flag, a tenant or the surface", async () => {
    const res = await middleware(
      request("alpha-roofing.customerready.app", "/", { [INDEXABLE_HEADER]: "0", "x-northlight-slug": "bravo-roofing", [SURFACE_HEADER]: "public" }),
    );
    expect(res.headers.get(`x-middleware-request-${INDEXABLE_HEADER}`)).toBe("1");
    expect(res.headers.get("x-northlight-slug")).toBe("alpha-roofing");
    // A client-sent "preview" is replaced too: the surface is the middleware's alone.
    const preview = await middleware(request("alpha-roofing.customerready.app", "/", { [SURFACE_HEADER]: "preview" }));
    expect(preview.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("public");
  });

  it("unpublished, a client-sent public surface on a share-token preview is replaced with preview", async () => {
    published["alpha-roofing"] = null;
    const token = await mintPreviewToken("alpha-roofing");
    const res = await middleware(
      request("alpha-roofing.customerready.app", "/", { cookie: `${PREVIEW_COOKIE}=${token}`, [SURFACE_HEADER]: "public" }),
    );
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/");
    expect(res.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("preview");
  });

  it("a test-mode publish answer is not published, so the surface is never public", async () => {
    const token = await mintPreviewToken("test-roofing");
    const res = await middleware(
      request("test-roofing.customerready.app", "/", { cookie: `${PREVIEW_COOKIE}=${token}`, [SURFACE_HEADER]: "public" }),
    );
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/");
    expect(res.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("preview");
  });

  it("unpublished, it is the gate again on the very next request", async () => {
    expect((await middleware(request("alpha-roofing.customerready.app"))).status).toBe(200);
    published["alpha-roofing"] = null;
    expectRefused(await middleware(request("alpha-roofing.customerready.app")));
    expect(calls).toEqual(["alpha-roofing", "alpha-roofing"]);
  });

  it("unpublished with a valid share token, it is the preview exactly as before: noindex, no-store, not published", async () => {
    published["alpha-roofing"] = null;
    const token = await mintPreviewToken("alpha-roofing");
    const res = await middleware(request("alpha-roofing.customerready.app", "/", { cookie: `${PREVIEW_COOKIE}=${token}` }));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/");
    expect(res.headers.get(`x-middleware-request-${INDEXABLE_HEADER}`)).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });

  it("a test-mode plan is not public while the constant is false", async () => {
    expectRefused(await middleware(request("test-roofing.customerready.app")));
  });

  it("a lookup that fails is the gate, never a public page", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    expectRefused(await middleware(request("alpha-roofing.customerready.app")));
  });

  it("files mode never asks and never serves without the token", async () => {
    process.env.DATA_BACKEND = "files";
    expectRefused(await middleware(request("alpha-roofing.customerready.app")));
    expect(calls).toEqual([]);
  });

  it("/_media on a published subdomain goes to the renderer, which checks again", async () => {
    const res = await middleware(request("alpha-roofing.customerready.app", "/_media/abc/640.webp"));
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/_media/abc/640.webp");
  });

  it("www and the control host are never looked up", async () => {
    await middleware(request("www.customerready.app"));
    await middleware(request("customerready.app"));
    expect(calls).toEqual([]);
  });
});
