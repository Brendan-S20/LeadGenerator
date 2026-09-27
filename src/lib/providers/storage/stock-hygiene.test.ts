/**
 * Stock bucket hygiene: `removeRejected` (a rejected library photo's bytes
 * go) and `sweepOrphanVariants` (a failed put's variants go), on the fake
 * over real re-encodes and a real `fakeDb` library, on the live store over a
 * scripted Storage API, and the shared guards on their own. The standing
 * claim under test: neither ever deletes an object a pending, approved or
 * withdrawn row names, and so never one a served page can reach.
 */

import sharp from "sharp";
import { beforeAll, describe, expect, it } from "vitest";
import { fakeDb } from "../db/fake";
import { DbError } from "../db/errors";
import type { StockMediaInsert, StockPhotoInsert, StockPhotoRow } from "../db/types";
import { StorageError } from "./errors";
import type { StorageLogRecord } from "./log";
import { fakeStockBytesStore } from "./memory";
import { stockVariantPaths } from "./paths";
import { orphanVariantPaths, runOrphanSweep, STOCK_SWEEP_MIN_AGE_MS, type SweepBucket, type SweepObject } from "./stock-hygiene";
import { supabaseStockBytesStore } from "./supabase";
import type { StockLibraryReader } from "./types";

const SLOW = 120_000;
const HOUR = 60 * 60 * 1000;
const T0 = new Date("2026-09-27T12:00:00.000Z");

const ID = {
  approved: "1a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  rejected: "2a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  pending: "3a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  withdrawn: "4a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  orphan: "5a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  young: "6a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
  rowNoMaster: "7a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
} as const;

const clock = (start = T0) => {
  let t = start.getTime();
  return { now: () => new Date(t), advance: (ms: number) => void (t += ms) };
};

let cachedPhoto: Buffer | null = null;
async function source(): Promise<Buffer> {
  cachedPhoto ??= await sharp({ create: { width: 1920, height: 1200, channels: 3, background: { r: 40, g: 90, b: 120 } } })
    .jpeg({ quality: 85 })
    .toBuffer();
  return cachedPhoto;
}

function libraryRow(id: string): StockPhotoInsert {
  const providerPhotoId = `9${id.slice(0, 6).replace(/[^0-9]/g, "1")}`;
  return {
    id,
    provider: "fake",
    providerPhotoId,
    pack: "trades_emergency",
    subjectId: "storm-clouds",
    kind: "atmosphere",
    altText: "Dark storm clouds across the sky.",
    contentType: "image/jpeg",
    width: 1920,
    height: 1200,
    providerPageUrl: `https://www.pexels.com/photo/${providerPhotoId}/`,
    photographerName: "A Photographer",
    photographerUrl: "https://www.pexels.com/@a",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/terms-of-service/",
    termsVersion: "Last updated: November 15th, 2024",
    termsReadOn: "2026-09-25",
    retrievedAt: "2026-09-25T11:00:00.000Z",
    sourceUrl: `https://images.pexels.com/photos/${providerPhotoId}/x.jpeg`,
    sourceSha256: "c".repeat(64),
    storagePath: `stock-photos/${id}/source.jpg`,
  };
}

const credit = { photographerName: "A Photographer", pageUrl: "https://www.pexels.com/photo/1/" };
const pathsOf = (id: string) => [`stock-photos/${id}/source.jpg`, ...stockVariantPaths(`stock-photos/${id}/source.jpg`).map((v) => v.path)];
const review = { reviewedBy: "Op Erator", reviewedAt: "2026-09-27T12:00:00.000Z" };

function mediaFrom(row: StockPhotoRow): StockMediaInsert {
  return {
    license: row.provider,
    stockPhotoId: row.id,
    storagePath: row.storagePath,
    altText: row.altText,
    attribution: `Photo by ${row.photographerName} on Pexels`,
    providerPhotoId: row.providerPhotoId,
    providerPageUrl: row.providerPageUrl,
    photographerName: row.photographerName,
    photographerUrl: row.photographerUrl,
    licenseName: row.licenseName,
    termsUrl: row.termsUrl,
    termsVersion: row.termsVersion,
    termsReadOn: row.termsReadOn,
    retrievedAt: row.retrievedAt,
    sourceUrl: row.sourceUrl,
    sourceSha256: row.sourceSha256,
    reviewStatus: "approved",
    reviewedAt: review.reviewedAt,
    reviewedBy: review.reviewedBy,
  };
}

async function kind(run: () => Promise<unknown>): Promise<string> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(StorageError);
  return (error as StorageError).kind;
}

/**
 * The world every fake case starts from: four complete puts whose rows are
 * approved (and placed on a tenant and served), rejected, pending and
 * withdrawn, all stored as the fetch path stores them, bytes first.
 */
async function world(failOn?: { storagePath: string; rendition: "1280.webp" }) {
  const c = clock();
  const db = fakeDb({ seed: { tenants: [{ slug: "alpha-drains" }] } });
  const store = fakeStockBytesStore({ now: c.now, ...(failOn ? { failOn } : {}) });
  for (const id of [ID.approved, ID.rejected, ID.pending, ID.withdrawn]) {
    await store.put({ storagePath: `stock-photos/${id}/source.jpg`, bytes: await source(), contentType: "image/jpeg", credit });
    await db.stockPhotos.insertPending(libraryRow(id));
  }
  const approved = await db.stockPhotos.approve(ID.approved, { ...review, attestation: "attested" });
  await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(approved));
  await db.stockPhotos.approve(ID.withdrawn, { ...review, attestation: "attested" });
  await db.stockPhotos.withdraw(ID.withdrawn, { withdrawnBy: "Op Erator", withdrawnAt: review.reviewedAt });
  await db.stockPhotos.reject(ID.rejected, review);
  return { c, db, store };
}

const served = async (store: ReturnType<typeof fakeStockBytesStore>, id: string) => (await store.read(`stock-photos/${id}/1280.webp`))?.bytes.length ?? 0;

describe("removeRejected on the fake", () => {
  // One world for the whole block, to keep the re-encodes (and the suite's
  // CPU) down: the refusals run first and must leave all 28 objects, and the
  // one destructive case runs last. Vitest runs these in order.
  let w: Awaited<ReturnType<typeof world>>;
  beforeAll(async () => {
    w = await world();
  }, SLOW);

  it("refuses an approved (placed and served), withdrawn or pending row before touching a byte, and says so by kind", async () => {
    const { db, store } = w;
    expect((await db.stockMedia.listBySlug("alpha-drains")).map((m) => m.stockPhotoId)).toEqual([ID.approved]);
    const before = await served(store, ID.approved);
    expect(before).toBeGreaterThan(0);
    for (const id of [ID.approved, ID.withdrawn, ID.pending]) {
      expect(await kind(() => store.removeRejected({ stockPhotoId: id, library: db.stockPhotos }))).toBe("refused");
    }
    expect(store.objects.size).toBe(28);
    expect(await served(store, ID.approved)).toBe(before);
  });

  it("never takes the caller's word: a reader that lies about the id, an unknown id and a malformed id are refused", async () => {
    const { db, store } = w;
    // A reader that answers "rejected" for someone else's row: the path is under the other id.
    const liar: StockLibraryReader = {
      getById: async () => ({ ...((await db.stockPhotos.getById(ID.rejected)) as StockPhotoRow), id: ID.approved, storagePath: `stock-photos/${ID.rejected}/source.jpg` }),
    };
    expect(await kind(() => store.removeRejected({ stockPhotoId: ID.approved, library: liar }))).toBe("invalid_request");
    expect(await kind(() => store.removeRejected({ stockPhotoId: ID.orphan, library: db.stockPhotos }))).toBe("not_found");
    expect(await kind(() => store.removeRejected({ stockPhotoId: "../approved", library: db.stockPhotos }))).toBe("invalid_request");
    expect(await kind(() => store.removeRejected({ stockPhotoId: ID.rejected.toUpperCase(), library: db.stockPhotos }))).toBe("invalid_request");
    expect(store.objects.size).toBe(28);
  });

  it("a rejected row cannot later become approved, so bytes it lost were never servable (0011's moves, the fake's parity)", async () => {
    const { db } = w;
    await expect(db.stockPhotos.approve(ID.rejected, { ...review, attestation: "attested" })).rejects.toBeInstanceOf(DbError);
    await expect(db.stockPhotos.reject(ID.approved, review)).rejects.toBeInstanceOf(DbError);
  });

  it("deletes exactly a rejected row's master and six variants; a re-run removes nothing and passes (runs last)", async () => {
    const { db, store } = w;
    expect(pathsOf(ID.rejected).every((p) => store.objects.has(p))).toBe(true);
    expect(await store.removeRejected({ stockPhotoId: ID.rejected, library: db.stockPhotos })).toEqual({ removed: 7 });
    expect(pathsOf(ID.rejected).some((p) => store.objects.has(p))).toBe(false);
    expect(await store.removeRejected({ stockPhotoId: ID.rejected, library: db.stockPhotos })).toEqual({ removed: 0 });
    // Every other photo's seven objects are still there.
    for (const id of [ID.approved, ID.pending, ID.withdrawn]) expect(pathsOf(id).every((p) => store.objects.has(p))).toBe(true);
    expect(store.objects.size).toBe(21);
    expect(await served(store, ID.approved)).toBeGreaterThan(0);
  });
});

describe("sweepOrphanVariants on the fake", () => {
  it(
    "removes the variants a failed put left, once an hour has passed, and nothing else",
    async () => {
      const { c, db, store } = await world({ storagePath: `stock-photos/${ID.orphan}/source.jpg`, rendition: "1280.webp" });
      // The put died writing 1280.webp: 640.avif, 640.webp and 1280.avif stay behind, no master, no row.
      await expect(store.put({ storagePath: `stock-photos/${ID.orphan}/source.jpg`, bytes: await source(), contentType: "image/jpeg", credit })).rejects.toMatchObject({
        kind: "upstream",
      });
      expect([...store.objects.keys()].filter((p) => p.includes(ID.orphan))).toEqual([
        `stock-photos/${ID.orphan}/640.avif`,
        `stock-photos/${ID.orphan}/640.webp`,
        `stock-photos/${ID.orphan}/1280.avif`,
      ]);
      const others = new Map([...store.objects].filter(([p]) => !p.includes(ID.orphan)).map(([p, o]) => [p, new Uint8Array(o.bytes)]));
      expect(others.size).toBe(28);

      // Too young: written now, swept only after the hour.
      expect(await store.sweepOrphanVariants({ library: db.stockPhotos, olderThan: new Date(c.now().getTime() - HOUR) })).toEqual({
        scanned: 5,
        sweptIds: [],
        removed: 0,
        truncated: false,
      });
      c.advance(2 * HOUR);
      expect(await store.sweepOrphanVariants({ library: db.stockPhotos, olderThan: new Date(c.now().getTime() - HOUR) })).toEqual({
        scanned: 5,
        sweptIds: [ID.orphan],
        removed: 3,
        truncated: false,
      });
      // The approved (served), withdrawn, pending and rejected sets are untouched, byte for byte.
      expect(new Map([...store.objects].map(([p, o]) => [p, new Uint8Array(o.bytes)]))).toEqual(others);
      expect(await served(store, ID.approved)).toBeGreaterThan(0);
    },
    SLOW,
  );

  it(
    "an orphan whose id has a library row, in any status, is never swept",
    async () => {
      const c = clock();
      const db = fakeDb();
      const path = `stock-photos/${ID.rowNoMaster}/source.jpg`;
      const store = fakeStockBytesStore({ now: c.now, failOn: { storagePath: path, rendition: "master" } });
      await expect(store.put({ storagePath: path, bytes: await source(), contentType: "image/jpeg", credit })).rejects.toBeInstanceOf(StorageError);
      expect(store.objects.size).toBe(6);
      await db.stockPhotos.insertPending(libraryRow(ID.rowNoMaster));
      c.advance(3 * HOUR);
      const olderThan = new Date(c.now().getTime() - HOUR);
      expect(await store.sweepOrphanVariants({ library: db.stockPhotos, olderThan })).toEqual({ scanned: 1, sweptIds: [], removed: 0, truncated: false });
      await db.stockPhotos.approve(ID.rowNoMaster, { ...review, attestation: "attested" });
      expect(await store.sweepOrphanVariants({ library: db.stockPhotos, olderThan })).toEqual({ scanned: 1, sweptIds: [], removed: 0, truncated: false });
      expect(store.objects.size).toBe(6);
    },
    SLOW,
  );

  it("refuses a cutoff under an hour old, so a put in flight is never swept", async () => {
    const c = clock();
    const store = fakeStockBytesStore({ now: c.now });
    const db = fakeDb();
    expect(await kind(() => store.sweepOrphanVariants({ library: db.stockPhotos, olderThan: c.now() }))).toBe("invalid_request");
    expect(await kind(() => store.sweepOrphanVariants({ library: db.stockPhotos, olderThan: new Date(c.now().getTime() - HOUR + 1) }))).toBe("invalid_request");
    expect(await kind(() => store.sweepOrphanVariants({ library: db.stockPhotos, olderThan: new Date("nope") }))).toBe("invalid_request");
    expect(STOCK_SWEEP_MIN_AGE_MS).toBe(HOUR);
  });
});

describe("the shared sweep guards", () => {
  const OLD = T0.getTime() - 5 * HOUR;
  const CUT = T0.getTime() - HOUR;
  const v = (name: string, createdAtMs: number | null = OLD, isFolder = false): SweepObject => ({ name, isFolder, createdAtMs });

  it("accepts only a directory of old variant files", () => {
    expect(orphanVariantPaths(ID.orphan, [v("640.avif"), v("640.webp")], CUT)).toEqual([`stock-photos/${ID.orphan}/640.avif`, `stock-photos/${ID.orphan}/640.webp`]);
    // A master anywhere: the put completed.
    for (const master of ["source.jpg", "source.png", "source.webp"]) expect(orphanVariantPaths(ID.orphan, [v("640.avif"), v(master)], CUT)).toBeNull();
    // Unrecognised, nested, young, undated, empty, or not a library id: left alone.
    expect(orphanVariantPaths(ID.orphan, [v("640.avif"), v("notes.txt")], CUT)).toBeNull();
    expect(orphanVariantPaths(ID.orphan, [v("640.avif"), v("sub", null, true)], CUT)).toBeNull();
    expect(orphanVariantPaths(ID.orphan, [v("640.avif"), v("640.webp", CUT)], CUT)).toBeNull();
    expect(orphanVariantPaths(ID.orphan, [v("640.avif", null)], CUT)).toBeNull();
    expect(orphanVariantPaths(ID.orphan, [], CUT)).toBeNull();
    expect(orphanVariantPaths("not-a-uuid", [v("640.avif")], CUT)).toBeNull();
  });

  it("a failed row read fails the sweep instead of reading as no row, and deletes nothing", async () => {
    const removed: string[] = [];
    const bucket: SweepBucket = {
      listDirectories: async () => ({ names: [ID.orphan, ID.young], truncated: false }),
      listDirectory: async () => [v("640.avif")],
      removePaths: async (paths) => (removed.push(...paths), paths.length),
    };
    const broken: StockLibraryReader = {
      getById: async () => {
        throw new DbError("upstream", "stockPhotos.getById", {}, "down");
      },
    };
    await expect(runOrphanSweep(bucket, { library: broken, olderThan: new Date(CUT) }, T0)).rejects.toBeInstanceOf(DbError);
    expect(removed).toEqual([]);
  });

  it("skips a directory too large to recognise and names outside the uuid form, and reports truncation", async () => {
    const removed: string[] = [];
    const bucket: SweepBucket = {
      listDirectories: async () => ({ names: ["README", ID.orphan, ID.young], truncated: true }),
      listDirectory: async (id) => (id === ID.young ? null : [v("1920.webp")]),
      removePaths: async (paths) => (removed.push(...paths), paths.length),
    };
    const report = await runOrphanSweep(bucket, { library: { getById: async () => null }, olderThan: new Date(CUT) }, T0);
    expect(report).toEqual({ scanned: 2, sweptIds: [ID.orphan], removed: 1, truncated: true });
    expect(removed).toEqual([`stock-photos/${ID.orphan}/1920.webp`]);
  });
});

// ------------------------------------------------------------ live, scripted

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };

interface Sent {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function live(handler: (req: Sent) => Response) {
  const sent: Sent[] = [];
  const logs: StorageLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : null;
    const req = { method: (init?.method ?? "GET").toUpperCase(), path: new URL(String(input)).pathname, body };
    sent.push(req);
    return handler(req);
  }) as typeof fetch;
  const store = supabaseStockBytesStore({ env: ENV, fetchImpl, logger: (r) => logs.push(r), sleep: async () => {}, random: () => 0.5, now: () => T0 });
  return { store, sent, logs };
}

const rejectedRow = (id: string, status: StockPhotoRow["status"] = "rejected") =>
  ({ ...libraryRow(id), status, reviewedAt: null, reviewedBy: null, reviewAttestation: null, withdrawnAt: null, withdrawnBy: null, createdAt: "x" }) as StockPhotoRow;

describe("removeRejected on the live store (scripted Storage)", () => {
  it("sends one DELETE naming exactly the seven keys, and logs a count with no id or path", async () => {
    const { store, sent, logs } = live((req) => json((req.body as { prefixes: string[] }).prefixes.map((name) => ({ name }))));
    const library: StockLibraryReader = { getById: async (id) => (id === ID.rejected ? rejectedRow(id) : null) };
    expect(await store.removeRejected({ stockPhotoId: ID.rejected, library })).toEqual({ removed: 7 });
    expect(sent).toEqual([
      {
        method: "DELETE",
        path: "/storage/v1/object/stock-photos",
        body: { prefixes: pathsOf(ID.rejected).map((p) => p.slice("stock-photos/".length)) },
      },
    ]);
    expect(logs.at(-1)).toMatchObject({ event: "storage.ok", op: "remove", removed: 7 });
    expect(JSON.stringify(logs)).not.toContain(ID.rejected);
  });

  it("an approved, withdrawn or pending row sends no request at all", async () => {
    for (const status of ["approved", "withdrawn", "pending"] as const) {
      const { store, sent, logs } = live(() => json([]));
      const library: StockLibraryReader = { getById: async (id) => rejectedRow(id, status) };
      expect(await kind(() => store.removeRejected({ stockPhotoId: ID.approved, library }))).toBe("refused");
      expect(sent).toEqual([]);
      expect(logs.at(-1)).toMatchObject({ event: "storage.refused", op: "remove", errorKind: "refused" });
    }
  });
});

describe("sweepOrphanVariants on the live store (scripted Storage)", () => {
  const old = new Date(T0.getTime() - 5 * HOUR).toISOString();
  const young = new Date(T0.getTime() - 10 * 60 * 1000).toISOString();
  const file = (name: string, created = old) => ({ name, id: `obj-${name}`, created_at: created, updated_at: created, metadata: {} });
  const folder = (name: string) => ({ name, id: null, updated_at: null, created_at: null, last_accessed_at: null, metadata: null });
  const full = ["1280.avif", "1280.webp", "1920.avif", "1920.webp", "640.avif", "640.webp", "source.jpg"].map((n) => file(n));

  const DIRS: Record<string, unknown[]> = {
    [ID.approved]: full,
    [ID.rejected]: full,
    [ID.orphan]: [file("640.avif"), file("640.webp"), file("1280.avif")],
    [ID.young]: [file("640.avif", young)],
    [ID.rowNoMaster]: [file("640.avif")],
  };
  const library: StockLibraryReader = {
    getById: async (id) => (id === ID.approved ? rejectedRow(id, "approved") : id === ID.rejected ? rejectedRow(id) : id === ID.rowNoMaster ? rejectedRow(id, "pending") : null),
  };

  function scripted() {
    return live((req) => {
      if (req.method === "POST" && req.path === "/storage/v1/object/list/stock-photos") {
        const { prefix, offset } = req.body as { prefix: string; offset: number };
        if (prefix === "") return json(offset === 0 ? [...Object.keys(DIRS).map(folder), folder("not-a-library-dir")] : []);
        return json(DIRS[prefix.replace(/\/$/, "")] ?? []);
      }
      if (req.method === "DELETE") return json((req.body as { prefixes: string[] }).prefixes.map((name) => ({ name })));
      return json({ message: "unexpected" }, 500);
    });
  }

  it("lists with storage-js's body, then deletes only the orphan's three variants, by exact key", async () => {
    const { store, sent, logs } = scripted();
    const report = await store.sweepOrphanVariants({ library, olderThan: new Date(T0.getTime() - HOUR) });
    expect(report).toEqual({ scanned: 5, sweptIds: [ID.orphan], removed: 3, truncated: false });
    expect(sent[0]).toEqual({
      method: "POST",
      path: "/storage/v1/object/list/stock-photos",
      body: { limit: 100, offset: 0, sortBy: { column: "name", order: "asc" }, prefix: "" },
    });
    const deletes = sent.filter((s) => s.method === "DELETE");
    expect(deletes).toEqual([
      { method: "DELETE", path: "/storage/v1/object/stock-photos", body: { prefixes: [`${ID.orphan}/640.avif`, `${ID.orphan}/640.webp`, `${ID.orphan}/1280.avif`] } },
    ]);
    // Directories are listed one level at a time, with the trailing slash.
    expect(sent.filter((s) => s.method === "POST").map((s) => (s.body as { prefix: string }).prefix)).toContain(`${ID.approved}/`);
    expect(logs.at(-1)).toMatchObject({ event: "storage.ok", op: "sweep", removed: 3, scanned: 5 });
    expect(JSON.stringify(logs)).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}/);
  });

  it("pages the root listing until a short page", async () => {
    const many = Array.from({ length: 100 }, (_, i) => folder(`${String(i).padStart(8, "0")}-0000-4000-8000-000000000000`));
    const { store, sent } = live((req) => {
      if (req.method === "POST") {
        const { prefix, offset } = req.body as { prefix: string; offset: number };
        if (prefix === "") return json(offset === 0 ? many : [folder(ID.orphan)]);
        return json([file("640.avif", young)]);
      }
      return json([]);
    });
    const report = await store.sweepOrphanVariants({ library: { getById: async () => null }, olderThan: new Date(T0.getTime() - HOUR) });
    expect(report.scanned).toBe(101);
    expect(report.removed).toBe(0);
    expect(sent.filter((s) => s.method === "POST" && (s.body as { prefix: string }).prefix === "").map((s) => (s.body as { offset: number }).offset)).toEqual([0, 100]);
    expect(sent.some((s) => s.method === "DELETE")).toBe(false);
  });

  it("a malformed listing fails as malformed_response and deletes nothing", async () => {
    const { store, sent } = live((req) => (req.method === "POST" ? json({ not: "a list" }) : json([])));
    expect(await kind(() => store.sweepOrphanVariants({ library, olderThan: new Date(T0.getTime() - HOUR) }))).toBe("malformed_response");
    expect(sent.some((s) => s.method === "DELETE")).toBe(false);
  });
});
