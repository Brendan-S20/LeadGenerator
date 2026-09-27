import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { ownerVariantPath } from "@/lib/providers/storage/paths";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { setMediaServeDepsForTests } from "@/app/_lib/media/serve";
import { approvePhotos } from "@/app/_lib/photos/review";
import { photoWorld, sendOwnerPhotos, TENANT_A, TENANT_B, type PhotoWorld } from "@/app/_lib/photos/testing";
import { GET } from "./route";

/**
 * `/_media/<tenant media id>/<width>.<format>` for owner photos (ADR-0019
 * decisions 6 and 7, sprint 2026-09-25-s): approved owner variants serve
 * exactly as stock's do, behind the same gate, with the same refusals. Driven
 * as Next drives it after the middleware's rewrite, over the photo world's
 * tables and the provider's real re-encoding owner fake, with synthetic
 * images only.
 */

const SECRET = "0123456789abcdef0123456789abcdef";
const A = "alpha-roofing";
const B = "beta-plumbing";
const OPERATOR = "Test Operator";

let world: PhotoWorld;
let cookieA: string;
let cookieB: string;
let crewA: string;
let crewB: string;
const seen: { headers: string; body: string }[] = [];

beforeAll(async () => {
  process.env.PREVIEW_SHARE_SECRET = SECRET;
  cookieA = await mintPreviewToken(A);
  cookieB = await mintPreviewToken(B);
});

beforeEach(async () => {
  world = photoWorld();
  crewA = (await sendOwnerPhotos(world, A, ["crew"])).ids.crew!;
  crewB = (await sendOwnerPhotos(world, B, ["crew"])).ids.crew!;
  const deps = { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now };
  await approvePhotos(A, [crewA], OPERATOR, deps);
  await approvePhotos(B, [crewB], OPERATOR, deps);
  setMediaServeDepsForTests({ owner: { tables: world.tables, bytes: world.bytes } });
}, 60_000);

afterEach(() => setMediaServeDepsForTests(null));

function request(opts: { host?: string; slug?: string; cookie?: string | null } = {}): NextRequest {
  const host = opts.host ?? `${A}.customerready.app`;
  const headers = new Headers({ host, "x-northlight-host": host, "x-northlight-slug": opts.slug ?? A });
  const cookie = opts.cookie === undefined ? cookieA : opts.cookie;
  if (cookie) headers.set("cookie", `${PREVIEW_COOKIE}=${cookie}`);
  return new NextRequest(new URL(`http://${host}/site/_media/x/y`), { headers });
}

async function get(mediaId: string, file: string, opts: Parameters<typeof request>[0] = {}): Promise<NextResponse & { bodyBytes: Buffer }> {
  const res = await GET(request(opts), { params: Promise.resolve({ mediaId, file }) });
  const bodyBytes = Buffer.from(await res.clone().arrayBuffer());
  seen.push({ headers: JSON.stringify([...res.headers.entries()]), body: bodyBytes.toString("latin1") });
  return Object.assign(res, { bodyBytes });
}

function expectRefused(res: NextResponse & { bodyBytes: Buffer }, label: string): void {
  expect(res.status, label).toBe(404);
  expect(res.headers.get("cache-control"), label).toBe("no-store, private");
  expect(res.headers.get("x-robots-tag"), label).toBe("noindex, nofollow");
  expect(res.headers.get("location"), label).toBeNull();
  expect(res.bodyBytes.toString("utf8"), label).toContain("This preview is not available");
}

const rowOf = (id: string) => world.state.media.find((m) => m.id === id)!;

describe("/_media, an approved owner photo", () => {
  it("serves each variant approval made: the stored bytes, typed, noindex, no-store, same-origin; a width wider than the master is the 404", async () => {
    for (const width of [640, 1280] as const) {
      for (const format of ["avif", "webp"] as const) {
        const res = await get(crewA, `${width}.${format}`);
        expect(res.status, `${width}.${format}`).toBe(200);
        expect(res.headers.get("content-type")).toBe(`image/${format}`);
        const stored = world.bytes.get(ownerVariantPath(rowOf(crewA).storagePath, width, format)!)!;
        expect(res.bodyBytes.equals(Buffer.from(stored))).toBe(true);
        expect(res.headers.get("cache-control")).toBe("no-store, private");
        expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
        expect(res.headers.get("x-content-type-options")).toBe("nosniff");
        expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
        expect(res.headers.get("location")).toBeNull();
      }
    }
    // The synthetic master is 1600 wide: no 1920 was made, so none serves.
    expectRefused(await get(crewA, "1920.webp"), "wider than the master");
  });

  it("never serves the master", async () => {
    for (const file of ["master.jpg", "master.webp", "source.jpg"]) expectRefused(await get(crewA, file), file);
  });
});

describe("/_media, review status and consent", () => {
  it("pending is the 404, even with variant bytes in the store (the row decides, not the bytes)", async () => {
    const pending = (await sendOwnerPhotos(world, A, ["job1_before"])).ids.job1_before!;
    expectRefused(await get(pending, "640.webp"), "pending");
    await world.bytes.writeVariants({ tenantId: TENANT_A, mediaId: pending });
    expect(world.bytes.get(ownerVariantPath(rowOf(pending).storagePath, 640, "webp")!)).not.toBeNull();
    expectRefused(await get(pending, "640.webp"), "pending with variants present");
  });

  it("withdrawn is the 404, from the moment the row is marked", async () => {
    expect((await get(crewA, "640.webp")).status).toBe(200);
    await world.tables.ownerMedia.markWithdrawn(A, crewA, { withdrawnBy: OPERATOR, at: world.now.toISOString() });
    expectRefused(await get(crewA, "640.webp"), "withdrawn row, bytes not yet removed");
    await world.bytes.remove({ tenantId: TENANT_A, mediaId: crewA });
    expectRefused(await get(crewA, "640.webp"), "withdrawn and removed");
  });

  it("rejected is the 404, even with variant bytes in the store", async () => {
    const extra = (await sendOwnerPhotos(world, A, ["job1_after"])).ids.job1_after!;
    await world.bytes.writeVariants({ tenantId: TENANT_A, mediaId: extra });
    await world.review.ownerReview.reject(A, extra, { reviewedBy: OPERATOR, at: world.now.toISOString() });
    expectRefused(await get(extra, "640.webp"), "rejected");
  });

  it("a photo whose consent grant was revoked is the 404", async () => {
    const grant = rowOf(crewA).consentGrantId;
    world.state.grants = world.state.grants.map((g) => (g.id === grant ? { ...g, revokedAt: world.now.toISOString() } : g));
    expectRefused(await get(crewA, "640.webp"), "grant revoked");
  });
});

describe("/_media, the host's tenant only, and the gate", () => {
  it("another tenant's owner photo is the 404 on this host, with this host's valid cookie; its own serves", async () => {
    expectRefused(await get(crewB, "640.webp"), "B's photo on A's host");
    expectRefused(await get(crewA, "640.webp", { host: `${B}.customerready.app`, slug: B, cookie: cookieB }), "A's photo on B's host");
    expect((await get(crewB, "640.webp", { host: `${B}.customerready.app`, slug: B, cookie: cookieB })).status).toBe(200);
    expect(rowOf(crewB).tenantId).toBe(TENANT_B);
  });

  it("no cookie, another tenant's cookie, or a forged slug header is the 404", async () => {
    expectRefused(await get(crewA, "640.webp", { cookie: null }), "no cookie");
    expectRefused(await get(crewA, "640.webp", { cookie: cookieB }), "B's cookie");
    expectRefused(await get(crewA, "640.webp", { host: `${B}.customerready.app`, slug: A, cookie: cookieB }), "forged slug");
  });

  it("a storage failure is a 503, never a leak", async () => {
    setMediaServeDepsForTests({
      owner: { tables: world.tables, bytes: { read: () => Promise.reject(new Error(`https://abc.supabase.co/storage/v1/object/owner-photos/${TENANT_A}`)) } },
    });
    const res = await get(crewA, "640.webp");
    expect(res.status).toBe(503);
    expect(res.bodyBytes.length).toBe(0);
  });

  it("no response carried a bucket path, a tenant id or a storage host", () => {
    expect(seen.length).toBeGreaterThan(15);
    for (const r of seen) {
      for (const needle of ["owner-photos", "supabase", "storage/v1", TENANT_A, TENANT_B, '"location"']) {
        expect(`${r.headers}\n${r.body}`.toLowerCase(), needle).not.toContain(needle.toLowerCase());
      }
    }
  });
});
