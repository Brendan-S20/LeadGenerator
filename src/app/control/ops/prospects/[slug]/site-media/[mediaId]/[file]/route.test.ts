import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { mintOperatorSession, OPS_SESSION_COOKIE, OPS_TOKEN_MIN_LENGTH } from "@/app/_lib/ops/gate";
import { fakeStockBytesStore, type FakeStockBytesStore } from "@/lib/providers/storage/memory";
import { setOpsSiteMediaDepsForTests } from "@/app/_lib/ops/site-media";
import type { MediaServeDeps } from "@/app/_lib/media/serve";
import { placeStockPhoto } from "@/app/_lib/media/stock-store";
import { approvedLibraryPhoto, memoryStockTables, storeLibraryBytes, type MemoryStockTables } from "@/app/_lib/media/testing";
import type { StockMediaRow, StockPhotoRow } from "@/app/_lib/media/stock-tables";
import { GET } from "./route";

/**
 * /ops/prospects/<slug>/site-media/<media id>/<W>.<fmt>, the operator's
 * back-office media serve, at its enforcement point: the route handler called
 * the way Next calls it. No ops layout runs in front of a route handler, so
 * the session check here is the only gate (INV-28 clause 3), and these refusal
 * cases do not get skipped: the bytes decorate a prospect's stored site.
 *
 * The tenant-host route (`src/app/site/_media/.../route.test.ts`) proves the
 * shared resolve in depth over both channels; this pins the operator gate, the
 * tenant scoping and the headers on the control-host serve.
 */

const TOKEN = "e".repeat(OPS_TOKEN_MIN_LENGTH);
const A = "alpha-roofing";
const B = "bravo-roofing";
const PHOTO_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const PHOTO_B = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ENV = { NODE_ENV: "production" };
const SLOW = 60_000;

let tables: MemoryStockTables;
let bytes: FakeStockBytesStore;
let photoA: StockPhotoRow;
let mediaA: StockMediaRow;
let mediaB: StockMediaRow;
let savedToken: string | undefined;

let seeded: FakeStockBytesStore;

function session(now: Date = new Date()): string {
  const s = mintOperatorSession({ now, env: { OPS_TOKEN: TOKEN } });
  if (s === null) throw new Error("expected a session");
  return s.value;
}

beforeAll(async () => {
  seeded = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
  const seedTables = memoryStockTables();
  await storeLibraryBytes(seeded, await approvedLibraryPhoto(seedTables, PHOTO_A));
  await storeLibraryBytes(seeded, await approvedLibraryPhoto(seedTables, PHOTO_B, { subjectId: "sunrise-clouds", altText: "Clouds lit by a sunrise." }));
}, SLOW);

beforeEach(async () => {
  savedToken = process.env.OPS_TOKEN;
  process.env.OPS_TOKEN = TOKEN;
  tables = memoryStockTables();
  bytes = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
  for (const [path, object] of seeded.objects) (bytes.objects as Map<string, typeof object>).set(path, object);
  photoA = await approvedLibraryPhoto(tables, PHOTO_A);
  await approvedLibraryPhoto(tables, PHOTO_B, { subjectId: "sunrise-clouds", altText: "Clouds lit by a sunrise." });
  mediaA = (await placeStockPhoto(A, PHOTO_A, { tables, env: ENV })).media;
  mediaB = (await placeStockPhoto(B, PHOTO_B, { tables, env: ENV })).media;
  setOpsSiteMediaDepsForTests({ tables, bytes });
}, SLOW);

afterEach(() => {
  setOpsSiteMediaDepsForTests(null);
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
});

async function get(
  slug: string,
  mediaId: string,
  file: string,
  cookie?: string,
  cookieName: string = OPS_SESSION_COOKIE,
): Promise<NextResponse & { bodyBytes: Buffer }> {
  const req = new NextRequest(`http://localhost/control/ops/prospects/${slug}/site-media/${mediaId}/${file}`, {
    headers: cookie === undefined ? {} : { cookie: `${cookieName}=${cookie}` },
  });
  const res = await GET(req, { params: Promise.resolve({ slug, mediaId, file }) });
  return Object.assign(res, { bodyBytes: Buffer.from(await res.clone().arrayBuffer()) });
}

function expectRefused(res: NextResponse & { bodyBytes: Buffer }, label: string): void {
  expect(res.status, label).toBe(404);
  expect(res.headers.get("cache-control"), label).toBe("no-store, private");
  expect(res.headers.get("x-robots-tag"), label).toBe("noindex, nofollow");
  expect(res.headers.get("content-type"), label).toBe("text/html; charset=utf-8");
  expect(res.headers.get("location"), label).toBeNull();
}

describe("without the operator session, nothing", () => {
  it("no cookie, a forged cookie, another token's session and an expired session are all the 404", async () => {
    expectRefused(await get(A, mediaA.id, "1280.webp"), "no cookie");
    expectRefused(await get(A, mediaA.id, "1280.webp", "v1.forged.value"), "forged");
    const other = mintOperatorSession({ now: new Date(), env: { OPS_TOKEN: "f".repeat(OPS_TOKEN_MIN_LENGTH) } })!.value;
    expectRefused(await get(A, mediaA.id, "1280.webp", other), "another token's session");
    expectRefused(await get(A, mediaA.id, "1280.webp", session(new Date(Date.now() - 13 * 60 * 60 * 1000))), "expired");
    expectRefused(await get(A, mediaA.id, "1280.webp", TOKEN, "nl_ops"), "retired raw-token cookie");
  });

  it("the session is checked before any store read: a refused request never reaches the tables", async () => {
    let reads = 0;
    const counting: MediaServeDeps = {
      tables: {
        stockPhotos: tables.stockPhotos,
        stockMedia: {
          ...tables.stockMedia,
          listBySlug: async (slug: string) => {
            reads += 1;
            return tables.stockMedia.listBySlug(slug);
          },
        },
      },
      bytes,
    };
    setOpsSiteMediaDepsForTests(counting);
    expectRefused(await get(A, mediaA.id, "1280.webp"), "no cookie");
    expect(reads).toBe(0);
    expect((await get(A, mediaA.id, "1280.webp", session())).status).toBe(200);
    expect(reads).toBe(1);
  });

  it("404s when OPS_TOKEN is unset, even presenting a session minted before", async () => {
    const v = session();
    delete process.env.OPS_TOKEN;
    expectRefused(await get(A, mediaA.id, "1280.webp", v), "token unset");
  });
});

describe("with the operator session", () => {
  it(
    "serves every variant of the slug's own row: the stored bytes, typed, noindex, no-store, nosniff, same-origin",
    async () => {
      const s = session();
      for (const width of [640, 1280, 1920]) {
        for (const format of ["avif", "webp"] as const) {
          const res = await get(A, mediaA.id, `${width}.${format}`, s);
          expect(res.status, `${width}.${format}`).toBe(200);
          expect(res.headers.get("content-type")).toBe(`image/${format}`);
          const stored = bytes.get(`stock-photos/${PHOTO_A}/${width}.${format}`)!;
          expect(res.bodyBytes.equals(Buffer.from(stored))).toBe(true);
          expect(res.headers.get("content-length")).toBe(String(stored.length));
          expect(res.headers.get("cache-control")).toBe("no-store, private");
          expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
          expect(res.headers.get("x-content-type-options")).toBe("nosniff");
          expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
          expect(res.headers.get("location")).toBeNull();
        }
      }
      expect(photoA.status).toBe("approved");
    },
    SLOW,
  );

  it("another slug's media id is the 404, and its own id under its own slug serves", async () => {
    const s = session();
    expectRefused(await get(A, mediaB.id, "1280.webp", s), "B's id under A");
    expectRefused(await get(B, mediaA.id, "1280.webp", s), "A's id under B");
    expect((await get(B, mediaB.id, "1280.webp", s)).status).toBe(200);
  });

  it("an unknown id, a malformed id and a malformed slug are the same 404", async () => {
    const s = session();
    expectRefused(await get(A, "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a", "1280.webp", s), "unknown id");
    expectRefused(await get(A, "not-a-uuid", "1280.webp", s), "malformed id");
    expectRefused(await get(A, mediaA.id.toUpperCase(), "1280.webp", s), "uppercase id");
    expectRefused(await get("Bad Slug", mediaA.id, "1280.webp", s), "malformed slug");
  });

  it("a width, format or file outside the closed sets is the 404, never a 400", async () => {
    const s = session();
    for (const file of ["800.webp", "1280.jpg", "1280.WEBP", "1280", "source.jpg", "1280.webp.png", ""]) {
      expectRefused(await get(A, mediaA.id, file, s), file);
    }
  });

  it("withdrawn: refused from the library withdrawal on (P3), before and after the tenant rows follow", async () => {
    const s = session();
    expect((await get(A, mediaA.id, "1280.webp", s)).status).toBe(200);
    await tables.stockPhotos.withdraw(PHOTO_A, { withdrawnBy: "Brendan Operator", withdrawnAt: "2026-09-26T00:00:00.000Z" });
    expect((await tables.stockMedia.listBySlug(A))[0]?.reviewStatus).toBe("approved");
    expectRefused(await get(A, mediaA.id, "1280.webp", s), "library withdrawn");
    expect(await tables.stockMedia.markWithdrawn(PHOTO_A)).toEqual({ updated: 1 });
    expectRefused(await get(A, mediaA.id, "1280.webp", s), "both withdrawn");
  });

  it("a row with no stored bytes is the 404, and a storage failure is a 503 with no body", async () => {
    const s = session();
    setOpsSiteMediaDepsForTests({ tables, bytes: fakeStockBytesStore() });
    expectRefused(await get(A, mediaA.id, "1280.webp", s), "no bytes");
    setOpsSiteMediaDepsForTests({ tables, bytes: { read: () => Promise.reject(new Error("stock-photos/x")) } });
    const res = await get(A, mediaA.id, "1280.webp", s);
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.bodyBytes.length).toBe(0);
  });
});
