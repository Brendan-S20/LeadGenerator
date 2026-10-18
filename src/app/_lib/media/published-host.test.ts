import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { serveMedia } from "./serve";

/**
 * ADR-0034: on a published tenant's own subdomain `/_media` needs no preview
 * cookie, asked again through the same rule the middleware used. The row
 * checks after the gate are unchanged (`owner.route.test.ts`, `route.test.ts`).
 */

const ENV = { PREVIEW_SHARE_SECRET: "0123456789abcdef0123456789abcdef" };
const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const SEGMENTS = { mediaId: "00000000-0000-4000-8000-000000000001", file: "640.webp" };

function request(headers: Record<string, string>): NextRequest {
  return new NextRequest(new URL(`http://${HOST}/_media/${SEGMENTS.mediaId}/${SEGMENTS.file}`), { headers: new Headers({ host: HOST, ...headers }) });
}

describe("/_media on a published subdomain", () => {
  it("with no cookie, asks whether the host's tenant is published, and refuses when it is not", async () => {
    const asked: string[] = [];
    const res = await serveMedia(request({ "x-northlight-slug": SLUG }), SEGMENTS, {
      env: ENV,
      isPublished: async (slug) => (asked.push(slug), false),
    });
    expect(asked).toEqual([SLUG]);
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });

  it("a valid cookie never asks", async () => {
    const asked: string[] = [];
    const token = await mintPreviewToken(SLUG, { env: ENV });
    await serveMedia(request({ "x-northlight-slug": SLUG, cookie: `${PREVIEW_COOKIE}=${token}` }), SEGMENTS, {
      env: ENV,
      isPublished: async (slug) => (asked.push(slug), true),
    });
    expect(asked).toEqual([]);
  });

  it("a slug header that is not the host's is refused before anything is asked", async () => {
    const asked: string[] = [];
    const res = await serveMedia(request({ "x-northlight-slug": "bravo-roofing" }), SEGMENTS, {
      env: ENV,
      isPublished: async (slug) => (asked.push(slug), true),
    });
    expect(res.status).toBe(404);
    expect(asked).toEqual([]);
  });
});
