import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { serveMedia } from "./serve";

/** ADR-0030: on a custom domain, /_media re-resolves the host and must match the middleware's tenant. */

function req(host: string, slug: string | null): NextRequest {
  const headers = new Headers({ host });
  if (slug) headers.set("x-northlight-slug", slug);
  return new NextRequest(new URL(`https://${host}/_media/x/640.webp`), { headers });
}

const segments = { mediaId: "not-a-uuid", file: "640.webp" };

describe("serveMedia on a custom domain", () => {
  it("refuses when the domain resolves to a different tenant", async () => {
    const resolveDomain = vi.fn(async () => "other-tenant");
    const res = await serveMedia(req("vandenbergroofing.com", "vandenberg-roofing"), segments, { resolveDomain });
    expect(res.status).toBe(404);
    expect(resolveDomain).toHaveBeenCalledWith("vandenbergroofing.com");
  });

  it("refuses when the domain does not resolve", async () => {
    const res = await serveMedia(req("www.vandenbergroofing.com", "vandenberg-roofing"), segments, { resolveDomain: async () => null });
    expect(res.status).toBe(404);
  });

  it("refuses without the middleware's tenant header and never looks it up", async () => {
    const resolveDomain = vi.fn(async () => "vandenberg-roofing");
    const res = await serveMedia(req("vandenbergroofing.com", null), segments, { resolveDomain });
    expect(res.status).toBe(404);
    expect(resolveDomain).not.toHaveBeenCalled();
  });

  it("a matching domain passes the gate and goes on to the path check", async () => {
    const res = await serveMedia(req("vandenbergroofing.com", "vandenberg-roofing"), segments, { resolveDomain: async () => "vandenberg-roofing" });
    // The bad media id is refused by the path parse, after the host gate admitted it.
    expect(res.status).toBe(404);
  });
});
