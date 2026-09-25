import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { mintOperatorSession, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { approvePhotos } from "@/app/_lib/photos/review";
import { setThumbnailDepsForTests, type ThumbnailDeps } from "@/app/_lib/photos/thumbnail";
import { photoWorld, sendOwnerPhotos, syntheticImage, TENANT_A, type PhotoWorld } from "@/app/_lib/photos/testing";
import { ownerVariantPath } from "@/lib/providers/storage/paths";
import { GET } from "./route";

/**
 * /ops/uploads/<slug>/<media id>, the operator's thumbnail of one owner photo,
 * at its enforcement point: the route handler called the way Next calls it.
 * No ops layout runs in front of a route handler, so the session check here
 * is the only gate (INV-28 clause 3), and these refusal cases do not get
 * skipped: the bytes are a customer's photo. Synthetic images only.
 */

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const A = "alpha-roofing";
const B = "beta-plumbing";

let world: PhotoWorld;
let pending: string;
let approved: string;
let savedToken: string | undefined;

function session(): string {
  const s = mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

beforeEach(async () => {
  savedToken = process.env.OPS_TOKEN;
  process.env.OPS_TOKEN = TOKEN;
  world = photoWorld();
  const sent = await sendOwnerPhotos(world, A, ["crew", "job1_before"]);
  approved = sent.ids.crew!;
  pending = sent.ids.job1_before!;
  await approvePhotos(A, [approved], "Test Operator", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
  setThumbnailDepsForTests({ tables: world.tables, bytes: world.bytes });
}, 60_000);

afterEach(() => {
  setThumbnailDepsForTests(null);
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
});

async function get(slug: string, mediaId: string, cookie?: string) {
  const req = new NextRequest(`http://localhost/control/ops/uploads/${slug}/${mediaId}`, {
    headers: cookie === undefined ? {} : { cookie: `${OPS_SESSION_COOKIE}=${cookie}` },
  });
  const res = await GET(req, { params: Promise.resolve({ slug, mediaId }) });
  return Object.assign(res, { bodyBytes: Buffer.from(await res.clone().arrayBuffer()) });
}

function expectRefused(res: Awaited<ReturnType<typeof get>>, label: string): void {
  expect(res.status, label).toBe(404);
  expect(res.headers.get("cache-control"), label).toBe("no-store, private");
  expect(res.headers.get("x-robots-tag"), label).toBe("noindex, nofollow");
  expect(res.headers.get("location"), label).toBeNull();
  expect(res.headers.get("content-type"), label).toBe("text/html; charset=utf-8");
}

describe("without the operator session, nothing", () => {
  it("no cookie, a forged cookie, and a session signed with another token are all the 404, for approved and pending alike", async () => {
    for (const id of [approved, pending]) {
      expectRefused(await get(A, id), "no cookie");
      expectRefused(await get(A, id, "v1.forged.value"), "forged");
      const other = mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: "f".repeat(OPS_TOKEN_MIN_LENGTH) } })!.value;
      expectRefused(await get(A, id, other), "another token's session");
    }
  });

  it("the session is checked before any read: a refused request never reaches the tables", async () => {
    let reads = 0;
    const counting: ThumbnailDeps = {
      tables: {
        ownerMedia: {
          ...world.tables.ownerMedia,
          getById: async (...args) => {
            reads += 1;
            return world.tables.ownerMedia.getById(...args);
          },
        },
      },
      bytes: world.bytes,
    };
    setThumbnailDepsForTests(counting);
    expectRefused(await get(A, approved), "no cookie");
    expect(reads).toBe(0);
    expect((await get(A, approved, session())).status).toBe(200);
    expect(reads).toBe(1);
  });
});

describe("with the operator session", () => {
  it("an approved photo serves its 640 WebP variant: the stored bytes, no-store, noindex, nosniff, same-origin", async () => {
    const res = await get(A, approved, session());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    const row = world.state.media.find((m) => m.id === approved)!;
    const stored = world.bytes.get(ownerVariantPath(row.storagePath, 640, "webp")!)!;
    expect(res.bodyBytes.equals(Buffer.from(stored))).toBe(true);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
    expect(res.headers.get("location")).toBeNull();
  });

  it("a pending photo serves the storage provider's in-memory thumbnail: WebP, at most 320 wide, no metadata, nothing written, no bucket path", async () => {
    const asked: unknown[] = [];
    const objectsBefore = [...world.bytes.objects.keys()].sort();
    setThumbnailDepsForTests({
      tables: world.tables,
      bytes: {
        read: world.bytes.read,
        readThumbnail: async (ref) => {
          asked.push(ref);
          return world.bytes.readThumbnail(ref);
        },
      },
    });
    const res = await get(A, pending, session());
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/webp");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("location")).toBeNull();
    expect(asked).toEqual([{ tenantId: TENANT_A, mediaId: pending }]);
    const sharp = (await import("sharp")).default;
    const meta = await sharp(res.bodyBytes).metadata();
    expect(meta.format).toBe("webp");
    expect(meta.width).toBeLessThanOrEqual(320);
    expect(meta.exif).toBeUndefined();
    expect(meta.xmp).toBeUndefined();
    expect(meta.iptc).toBeUndefined();
    expect(meta.icc).toBeUndefined();
    // Read only: the store holds exactly what it held before.
    expect([...world.bytes.objects.keys()].sort()).toEqual(objectsBefore);
    const raw = `${JSON.stringify([...res.headers.entries()])}\n${res.bodyBytes.toString("latin1")}`.toLowerCase();
    for (const needle of ["owner-photos", "supabase", "storage/v1", TENANT_A]) expect(raw).not.toContain(needle);
  });

  it("with the thumbnail read wired, a rejected or withdrawn photo is still the 404 and the reader is never asked", async () => {
    const webp = await syntheticImage("webp", 320, 200, 91);
    let asked = 0;
    setThumbnailDepsForTests({
      tables: world.tables,
      bytes: {
        read: world.bytes.read,
        async readThumbnail() {
          asked += 1;
          return { contentType: "image/webp", bytes: webp };
        },
      },
    });
    const s = session();
    await world.review.ownerReview.reject(A, pending, { reviewedBy: "Test Operator", at: world.now.toISOString() });
    expectRefused(await get(A, pending, s), "rejected");
    await world.tables.ownerMedia.markWithdrawn(A, approved, { withdrawnBy: "Test Operator", at: world.now.toISOString() });
    expectRefused(await get(A, approved, s), "withdrawn");
    expect(asked).toBe(0);
  });

  it("another tenant's slug, a withdrawn or rejected photo, and malformed ids are the 404", async () => {
    const s = session();
    expectRefused(await get(B, approved, s), "A's photo under B's slug");
    expectRefused(await get(A, "not-a-uuid", s), "malformed id");
    expectRefused(await get("Bad Slug", approved, s), "malformed slug");
    await world.review.ownerReview.reject(A, pending, { reviewedBy: "Test Operator", at: world.now.toISOString() });
    expectRefused(await get(A, pending, s), "rejected");
    await world.tables.ownerMedia.markWithdrawn(A, approved, { withdrawnBy: "Test Operator", at: world.now.toISOString() });
    expectRefused(await get(A, approved, s), "withdrawn");
  });

  it("bytes that are not WebP are the 404, and a storage failure is a 503 with no body", async () => {
    const s = session();
    setThumbnailDepsForTests({ tables: world.tables, bytes: { read: async () => ({ contentType: "image/webp", bytes: new TextEncoder().encode("<svg onload=x>") }) } });
    expectRefused(await get(A, approved, s), "not webp");
    setThumbnailDepsForTests({ tables: world.tables, bytes: { read: () => Promise.reject(new Error("owner-photos/x")) } });
    const res = await get(A, approved, s);
    expect(res.status).toBe(503);
    expect(res.bodyBytes.length).toBe(0);
  });
});
