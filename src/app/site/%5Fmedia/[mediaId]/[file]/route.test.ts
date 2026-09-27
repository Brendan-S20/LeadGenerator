import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextRequest, type NextResponse } from "next/server";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { fakeStockBytesStore, type FakeStockBytesStore } from "@/lib/providers/storage/memory";
import { readStockMetadata } from "@/lib/providers/storage/reencode";
import { mintPreviewToken, PREVIEW_COOKIE } from "@/app/_lib/preview-token";
import { setMediaServeDepsForTests, type MediaServeDeps } from "@/app/_lib/media/serve";
import { placeStockPhoto } from "@/app/_lib/media/stock-store";
import { stockTablesFrom, type StockMediaRow, type StockPhotoRow, type StockTables } from "@/app/_lib/media/stock-tables";
import { approvedLibraryPhoto, storeLibraryBytes } from "@/app/_lib/media/testing";
import { ensureTenant, TEST_BACKEND } from "@/app/_lib/testing/store-backend";
import { GET } from "./route";

/**
 * `/_media/<tenant media id>/<width>.<format>`: INV-29 S2's serving half.
 * The handler is driven as Next drives it after the middleware's rewrite
 * (host, slug header, cookie), over the provider's own fake db and the real
 * re-encoding fake bytes store, so what is served is exactly what `put`
 * stored under the library id.
 */

const SECRET = "0123456789abcdef0123456789abcdef";
const ENV = { NODE_ENV: "production" };
const A = "alpha-roofing";
const B = "bravo-roofing";
const PHOTO_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const PHOTO_B = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const SLOW = 60_000;

let db: FakeDb;
let tables: StockTables;
let bytes: FakeStockBytesStore;
let photoA: StockPhotoRow;
let mediaA: StockMediaRow;
let mediaB: StockMediaRow;
let cookieA: string;
let cookieB: string;
/** Every response a test produced, for the no-bucket-URL sweep. */
const seen: { status: number; headers: string; body: string }[] = [];

// One re-encode for the file, then the stored objects are copied into each
// test's fresh store, so every test starts from the same bytes.
let seeded: FakeStockBytesStore;

beforeAll(async () => {
  process.env.PREVIEW_SHARE_SECRET = SECRET;
  cookieA = await mintPreviewToken(A);
  cookieB = await mintPreviewToken(B);
  seeded = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
  const seedTables = stockTablesFrom(fakeDb());
  await storeLibraryBytes(seeded, await approvedLibraryPhoto(seedTables, PHOTO_A));
  await storeLibraryBytes(seeded, await approvedLibraryPhoto(seedTables, PHOTO_B, { subjectId: "sunrise-clouds", altText: "Clouds lit by a sunrise." }));
}, SLOW);

beforeEach(async () => {
  db = fakeDb();
  tables = stockTablesFrom(db);
  bytes = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
  for (const [path, object] of seeded.objects) (bytes.objects as Map<string, typeof object>).set(path, object);
  await ensureTenant(A, db);
  await ensureTenant(B, db);
  photoA = await approvedLibraryPhoto(tables, PHOTO_A);
  await approvedLibraryPhoto(tables, PHOTO_B, { subjectId: "sunrise-clouds", altText: "Clouds lit by a sunrise." });
  mediaA = (await placeStockPhoto(A, PHOTO_A, { tables, env: ENV })).media;
  mediaB = (await placeStockPhoto(B, PHOTO_B, { tables, env: ENV })).media;
  install({ tables, bytes });
});

afterEach(() => setMediaServeDepsForTests(null));

function install(deps: MediaServeDeps): void {
  setMediaServeDepsForTests(deps);
}

function request(opts: { host?: string; slug?: string | null; cookie?: string | null; path?: string } = {}): NextRequest {
  const host = opts.host ?? `${A}.customerready.app`;
  const headers = new Headers({ host, "x-northlight-host": host });
  const slug = opts.slug === undefined ? A : opts.slug;
  if (slug) headers.set("x-northlight-slug", slug);
  const cookie = opts.cookie === undefined ? cookieA : opts.cookie;
  if (cookie) headers.set("cookie", `${PREVIEW_COOKIE}=${cookie}`);
  return new NextRequest(new URL(`http://${host}${opts.path ?? "/site/_media/x/y"}`), { headers });
}

async function get(mediaId: string, file: string, opts: Parameters<typeof request>[0] = {}): Promise<NextResponse & { bodyBytes: Buffer }> {
  const res = await GET(request(opts), { params: Promise.resolve({ mediaId, file }) });
  const bodyBytes = Buffer.from(await res.clone().arrayBuffer());
  seen.push({ status: res.status, headers: JSON.stringify([...res.headers.entries()]), body: bodyBytes.toString("latin1") });
  return Object.assign(res, { bodyBytes });
}

function expectRefused(res: NextResponse & { bodyBytes: Buffer }, label: string): void {
  expect(res.status, label).toBe(404);
  expect(res.headers.get("cache-control"), label).toBe("no-store, private");
  expect(res.headers.get("x-robots-tag"), label).toBe("noindex, nofollow");
  expect(res.headers.get("content-type"), label).toBe("text/html; charset=utf-8");
  expect(res.headers.get("location"), label).toBeNull();
  expect(res.bodyBytes.toString("utf8"), label).toContain("This preview is not available");
}

describe("/_media, a valid request", () => {
  it(
    "serves every variant of the tenant's own row: the stored bytes, typed, credited, noindex, no-store, same-origin",
    async () => {
      for (const width of [640, 1280, 1920]) {
        for (const format of ["avif", "webp"] as const) {
          const res = await get(mediaA.id, `${width}.${format}`);
          expect(res.status).toBe(200);
          expect(res.headers.get("content-type")).toBe(`image/${format}`);
          const stored = bytes.get(`stock-photos/${PHOTO_A}/${width}.${format}`)!;
          expect(res.bodyBytes.equals(Buffer.from(stored))).toBe(true);
          expect(res.headers.get("content-length")).toBe(String(stored.length));
          expect(res.headers.get("cache-control")).toBe("no-store, private");
          expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
          expect(res.headers.get("x-content-type-options")).toBe("nosniff");
          expect(res.headers.get("cross-origin-resource-policy")).toBe("same-origin");
          expect(res.headers.get("location")).toBeNull();
          // S8 travels with the served bytes.
          expect(await readStockMetadata(res.bodyBytes)).toMatchObject({ photographerName: photoA.photographerName, pageUrl: photoA.providerPageUrl });
        }
      }
    },
    SLOW,
  );

  it("never serves the master, whatever the file is called", async () => {
    for (const file of ["source.jpg", "source.webp", "master.webp"]) expectRefused(await get(mediaA.id, file), file);
  });
});

describe("/_media, the host's tenant only", () => {
  it("another tenant's media id is the 404 on this tenant's host, with this tenant's valid cookie", async () => {
    expectRefused(await get(mediaB.id, "1280.webp"), "B's id on A's host");
    // And the other way round.
    expectRefused(await get(mediaA.id, "1280.webp", { host: `${B}.customerready.app`, slug: B, cookie: cookieB }), "A's id on B's host");
    // B's own id on B's host serves, so the refusal above is the tenant check and nothing else.
    expect((await get(mediaB.id, "1280.webp", { host: `${B}.customerready.app`, slug: B, cookie: cookieB })).status).toBe(200);
  });

  it("an unknown id is the same 404", async () => {
    expectRefused(await get("9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a", "1280.webp"), "unknown id");
  });
});

describe("/_media, the gate, checked again here", () => {
  it("no cookie, a malformed cookie, and another tenant's cookie are all the 404", async () => {
    expectRefused(await get(mediaA.id, "1280.webp", { cookie: null }), "no cookie");
    expectRefused(await get(mediaA.id, "1280.webp", { cookie: "1.abc.AAAAAAAAAAAAAAAAAAAAAA" }), "bad cookie");
    expectRefused(await get(mediaA.id, "1280.webp", { cookie: cookieB }), "B's cookie on A's host");
  });

  it("the slug must come from the host: a missing, forged or mismatched slug header is the 404", async () => {
    expectRefused(await get(mediaA.id, "1280.webp", { slug: null }), "no slug header");
    // A visitor naming tenant A while asking from B's host with B's cookie.
    expectRefused(await get(mediaA.id, "1280.webp", { host: `${B}.customerready.app`, slug: A, cookie: cookieB }), "forged slug");
    // The tenant's own id, host and cookie, with a header naming another
    // tenant: something upstream is wrong, so nothing is served.
    expectRefused(await get(mediaA.id, "1280.webp", { slug: B }), "header disagrees with host");
    expectRefused(await get(mediaA.id, "1280.webp", { host: "app.customerready.app", slug: A }), "control host");
    expectRefused(await get(mediaA.id, "1280.webp", { host: "vandenbergroofing.com", slug: A }), "custom domain");
    expectRefused(await get(mediaA.id, "1280.webp", { host: `x.${A}.customerready.app`, slug: A }), "nested host");
  });
});

describe("/_media, review status", () => {
  it("a row that is not approved is the 404", async () => {
    const pending = {
      stockPhotos: tables.stockPhotos,
      stockMedia: { ...tables.stockMedia, listBySlug: async (slug: string) => (await tables.stockMedia.listBySlug(slug)).map((r) => ({ ...r, reviewStatus: "pending" as never })) },
    };
    install({ tables: pending, bytes });
    expectRefused(await get(mediaA.id, "1280.webp"), "pending row");
  });

  it("withdrawn: refused from the library withdrawal on, before and after the tenant rows follow (P3)", async () => {
    expect((await get(mediaA.id, "1280.webp")).status).toBe(200);
    await tables.stockPhotos.withdraw(PHOTO_A, { withdrawnBy: "Brendan Operator", withdrawnAt: "2026-09-26T00:00:00.000Z" });
    // The window between the two moves: the tenant row still says approved.
    expect((await tables.stockMedia.listBySlug(A))[0]?.reviewStatus).toBe("approved");
    expectRefused(await get(mediaA.id, "1280.webp"), "library withdrawn");
    expect(await tables.stockMedia.markWithdrawn(PHOTO_A)).toEqual({ updated: 1 });
    expectRefused(await get(mediaA.id, "1280.webp"), "both withdrawn");
    // B's photo is untouched.
    expect((await get(mediaB.id, "640.avif", { host: `${B}.customerready.app`, slug: B, cookie: cookieB })).status).toBe(200);
  });
});

describe("/_media, the path", () => {
  it("a width, format or id outside the closed sets is the 404, never a 400", async () => {
    for (const [id, file] of [
      [mediaA.id, "800.webp"],
      [mediaA.id, "1280.jpg"],
      [mediaA.id, "1280.WEBP"],
      [mediaA.id, "1280.webp.png"],
      [mediaA.id, "1280"],
      [mediaA.id, ""],
      [mediaA.id.toUpperCase(), "1280.webp"],
      ["not-a-uuid", "1280.webp"],
      [`${mediaA.id}/..`, "1280.webp"],
      [PHOTO_A, "1280.webp"],
    ] as const) {
      expectRefused(await get(id, file), `${id} ${file}`);
    }
  });
});

describe("/_media, the bytes", () => {
  it("a row with no stored variant is the 404", async () => {
    install({ tables, bytes: fakeStockBytesStore() });
    expectRefused(await get(mediaA.id, "1280.webp"), "no bytes");
  });

  it("bytes that are not the named format are the 404, never served under the wrong type", async () => {
    install({ tables, bytes: { read: async () => ({ contentType: "image/webp", bytes: new TextEncoder().encode("<html><script>x</script></html>") }) } });
    expectRefused(await get(mediaA.id, "1280.webp"), "html under webp");
    const avif = bytes.get(`stock-photos/${PHOTO_A}/1280.avif`)!;
    install({ tables, bytes: { read: async () => ({ contentType: "image/webp", bytes: avif }) } });
    expectRefused(await get(mediaA.id, "1280.webp"), "avif under webp");
  });

  it("a storage failure is a 503 with no-store and noindex and no body", async () => {
    install({ tables, bytes: { read: () => Promise.reject(new Error(`https://abc.supabase.co/storage/v1/object/stock-photos/${PHOTO_A}/1280.webp`)) } });
    const res = await get(mediaA.id, "1280.webp");
    expect(res.status).toBe(503);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.bodyBytes.length).toBe(0);
  });

  it.skipIf(TEST_BACKEND !== "files")("files mode has no stock library: every request is the 404", async () => {
    setMediaServeDepsForTests(null);
    expectRefused(await get(mediaA.id, "1280.webp"), "files mode");
  });
});

describe("/_media, nothing about the bucket leaks", () => {
  it("no response so far carried a Storage URL, the bucket name, a library id or a Location", () => {
    expect(seen.length).toBeGreaterThan(30);
    for (const r of seen) {
      for (const needle of ["supabase", "storage/v1", "stock-photos", "images.pexels.com", PHOTO_A, PHOTO_B, '"location"']) {
        expect(`${r.headers}\n${r.body}`.toLowerCase(), `${r.status} ${needle}`).not.toContain(needle.toLowerCase());
      }
    }
  });
});
