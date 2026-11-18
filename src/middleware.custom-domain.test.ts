import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER, middleware } from "@/middleware";
import { clearDomainCache } from "@/lib/domains/resolve";
import { SURFACE_HEADER } from "@/app/_lib/leads/contract";

/** ADR-0030: custom domain serving in the middleware. */

const saved = { ...process.env };
let served: Record<string, string> = {};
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

beforeEach(() => {
  process.env.DATA_BACKEND = "postgres";
  process.env.SUPABASE_URL = "https://proj.supabase.co";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";
  served = { "vandenbergroofing.com": "vandenberg-roofing" };
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const { p_domain } = JSON.parse(String(init.body)) as { p_domain: string };
      calls.push(p_domain);
      if (p_domain === "broken.com") return new Response("{}", { status: 503 });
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

describe("custom domains", () => {
  it("a resolved domain renders its tenant, indexable, on the public lead surface", async () => {
    const res = await middleware(request("VandenbergRoofing.com:443", "/services"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-middleware-rewrite")).toContain("/site/services");
    expect(res.headers.get("x-northlight-slug")).toBe("vandenberg-roofing");
    expect(res.headers.get("x-robots-tag")).toBeNull();
    expect(res.headers.get(`x-middleware-request-${INDEXABLE_HEADER}`)).toBe("1");
    // Public, and still inert: LEAD_CAPTURE_LIVE is read before the surface.
    expect(res.headers.get(`x-middleware-request-${SURFACE_HEADER}`)).toBe("public");
    expect(calls).toEqual(["vandenbergroofing.com"]);
  });

  it("a visitor cannot name a tenant or the indexable flag", async () => {
    const res = await middleware(request("unknown.com", "/", { "x-northlight-slug": "vandenberg-roofing", [INDEXABLE_HEADER]: "1" }));
    expectRefused(res);
  });

  it.each(["unknown.com", "broken.com", "127.0.0.1", "foo.vercel.app.evil.com"])("%s is refused", async (host) => {
    expectRefused(await middleware(request(host)));
  });

  it("a removed or unpublished domain stops serving once the function says null", async () => {
    served = {};
    expectRefused(await middleware(request("vandenbergroofing.com")));
  });

  it("www redirects to the resolved apex, keeping path and query, never a Host-built target", async () => {
    const res = await middleware(request("www.vandenbergroofing.com", "//evil.example/x?a=1"));
    expect(res.status).toBe(308);
    const loc = new URL(res.headers.get("location") ?? "");
    expect(loc.origin).toBe("https://vandenbergroofing.com");
    expect(loc.search).toBe("?a=1");
  });

  it("www of an unknown domain is refused, not redirected", async () => {
    expectRefused(await middleware(request("www.unknown.com")));
  });

  it("the preview subdomain stays noindex", async () => {
    const res = await middleware(request("vandenberg-roofing.customerready.app"));
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("our own domains never reach the lookup", async () => {
    await middleware(request("x.y.customerready.app"));
    expect(calls).toEqual([]);
  });
});
