/**
 * `fakeDb().stockPhotos` and `.stockMedia` (0011, ADR-0020 decision 3): the
 * semantics callers rely on, the same ones `stock-postgres.test.ts` pins for
 * the request shapes and `stock.pg.test.ts` proves against the schema.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PACK_IDS } from "@/lib/industry/packs";
import { DbError } from "./errors";
import { fakeDb } from "./fake";
import { STOCK_PACK_PATTERN } from "./rules";
import { STOCK_WITHDRAW_REASONS as NOTICE_REASONS } from "../email/templates";
import { STOCK_MEDIA_SLOT, STOCK_WITHDRAW_REASONS, type StockMediaInsert, type StockPhotoInsert, type StockPhotoRow } from "./types";

const T0 = new Date("2026-09-25T12:00:00.000Z");
const clock = () => {
  let t = T0.getTime();
  return { now: () => new Date(t), advance: (ms: number) => void (t += ms) };
};

const ID_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ID_B = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ID_C = "fa0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";

function photo(id: string, overrides: Partial<StockPhotoInsert> = {}): StockPhotoInsert {
  const providerPhotoId = overrides.providerPhotoId ?? `20144${id.slice(0, 2)}`;
  return {
    id,
    provider: "pexels",
    providerPhotoId,
    pack: "trades_emergency",
    subjectId: "storm-clouds",
    kind: "atmosphere",
    altText: "Dark storm clouds across the sky.",
    contentType: "image/jpeg",
    width: 3000,
    height: 2000,
    providerPageUrl: `https://www.pexels.com/photo/${providerPhotoId}/`,
    photographerName: "A Photographer",
    photographerUrl: "https://www.pexels.com/@a",
    licenseName: "Pexels License",
    termsUrl: "https://www.pexels.com/terms-of-service/",
    termsVersion: "Last updated: November 15th, 2024",
    termsReadOn: "2026-09-25",
    retrievedAt: "2026-09-25T11:00:00.000Z",
    sourceUrl: `https://images.pexels.com/photos/${providerPhotoId}/pexels-photo-${providerPhotoId}.jpeg`,
    sourceSha256: "c".repeat(64),
    storagePath: `stock-photos/${id}/source.jpg`,
    ...overrides,
  };
}

function mediaFrom(row: StockPhotoRow, overrides: Partial<StockMediaInsert> = {}): StockMediaInsert {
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
    reviewedAt: row.reviewedAt ?? "2026-09-25T13:00:00.000Z",
    reviewedBy: row.reviewedBy ?? "Brendan Operator",
    ...overrides,
  };
}

const APPROVAL = { reviewedBy: "Brendan Operator", reviewedAt: "2026-09-25T13:00:00.000Z", attestation: "I attest bound 3 for Plumbing." };

async function dbError(promise: Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

function seeded() {
  const c = clock();
  const db = fakeDb({ now: c.now, seed: { tenants: [{ slug: "alpha-drains" }, { slug: "bravo-heating" }] } });
  return { db, clock: c };
}

describe("fakeDb stockPhotos: inserts are pending and idempotent by (provider, photo, pack)", () => {
  it("a new row is born pending with no review fields; a repeat returns the first row untouched", async () => {
    const { db } = seeded();
    const first = await db.stockPhotos.insertPending(photo(ID_A));
    expect(first.inserted).toBe(true);
    expect(first.photo).toMatchObject({
      id: ID_A,
      status: "pending",
      reviewedAt: null,
      reviewedBy: null,
      reviewAttestation: null,
      withdrawnAt: null,
      withdrawnBy: null,
      createdAt: T0.toISOString(),
    });
    const again = await db.stockPhotos.insertPending(photo(ID_B, { providerPhotoId: first.photo.providerPhotoId, storagePath: `stock-photos/${ID_B}/source.jpg` }));
    expect(again).toEqual({ inserted: false, photo: first.photo });
    expect(db.counts().stockPhotos).toBe(1);
    // The same photo in another pack is another row (one review per photo and pack).
    const other = await db.stockPhotos.insertPending(
      photo(ID_B, { providerPhotoId: first.photo.providerPhotoId, pack: "medical_dental", storagePath: `stock-photos/${ID_B}/source.jpg` }),
    );
    expect(other.inserted).toBe(true);
    expect(db.counts().stockPhotos).toBe(2);
  });

  it("mirrors 0011's named CHECKs for a pexels row", async () => {
    const { db } = seeded();
    const cases: [Partial<StockPhotoInsert>, string][] = [
      [{ provider: "unsplash" as never }, "stock_photos_pexels_only"],
      [{ width: 1920, height: 1280 }, "stock_photos_floors"],
      [{ width: 3000, height: 3000 }, "stock_photos_floors"],
      [{ storagePath: `stock-photos/${ID_B}/source.jpg` }, "stock_photos_storage_under_own_id"],
      [{ sourceUrl: "https://www.pexels.com/photo/1.jpeg" }, "stock_photos_source_url_check"],
      [{ providerPageUrl: "https://example.com/p/1/" }, "stock_photos_provider_page_url_check"],
      [{ licenseName: "Unsplash License" }, "stock_photos_license_name_check"],
      [{ termsUrl: "https://www.pexels.com/license/" }, "stock_photos_terms_url_check"],
      [{ sourceSha256: "C".repeat(64) }, "stock_photos_source_sha256_check"],
      [{ photographerName: "  " }, "stock_photos_photographer_name_check"],
      [{ pack: "Trades" }, "stock_photos_pack_check"],
      [{ pack: "2trades" }, "stock_photos_pack_check"],
      [{ pack: "trades-emergency" }, "stock_photos_pack_check"],
    ];
    for (const [patch, constraint] of cases) {
      const error = await dbError(db.stockPhotos.insertPending(photo(ID_A, patch)), "constraint");
      expect(error.constraint, constraint).toBe(constraint);
    }
    expect(db.counts().stockPhotos).toBe(0);
  });

  it("holds a fake-provider row (under test only), without the Pexels hosts or floors", async () => {
    const { db } = seeded();
    const { inserted } = await db.stockPhotos.insertPending(
      photo(ID_A, { provider: "fake", width: 1920, height: 1280, sourceUrl: "https://stock.fake.invalid/1.png", providerPageUrl: "https://stock.fake.invalid/photos/1" }),
    );
    expect(inserted).toBe(true);
  });

  it("getById and findByProviderPhoto read any status; an unknown or malformed id is null", async () => {
    const { db } = seeded();
    const { photo: row } = await db.stockPhotos.insertPending(photo(ID_A));
    await db.stockPhotos.reject(ID_A, { reviewedBy: "Brendan Operator", reviewedAt: APPROVAL.reviewedAt });
    expect((await db.stockPhotos.getById(ID_A))?.status).toBe("rejected");
    expect((await db.stockPhotos.findByProviderPhoto("pexels", row.providerPhotoId, "trades_emergency"))?.id).toBe(ID_A);
    expect(await db.stockPhotos.findByProviderPhoto("pexels", row.providerPhotoId, "medical_dental")).toBeNull();
    expect(await db.stockPhotos.getById(ID_B)).toBeNull();
    expect(await db.stockPhotos.getById("not-a-uuid")).toBeNull();
  });
});

describe("fakeDb stockPhotos: the three review moves, not_found and conflict", () => {
  it("approve moves pending to approved and records who, when and the attestation", async () => {
    const { db } = seeded();
    await db.stockPhotos.insertPending(photo(ID_A));
    const approved = await db.stockPhotos.approve(ID_A, { ...APPROVAL, reviewedAt: "2026-09-25T13:00:00Z" });
    expect(approved).toMatchObject({
      status: "approved",
      reviewedBy: "Brendan Operator",
      reviewedAt: "2026-09-25T13:00:00.000Z",
      reviewAttestation: APPROVAL.attestation,
    });
    const error = await dbError(db.stockPhotos.approve(ID_A, APPROVAL), "conflict");
    expect(error.op).toBe("stockPhotos.approve");
    await dbError(db.stockPhotos.reject(ID_A, APPROVAL), "conflict");
  });

  it("an unknown or malformed id is not_found; a blank name, attestation or bad time is invalid_request and writes nothing", async () => {
    const { db } = seeded();
    await dbError(db.stockPhotos.approve(ID_A, APPROVAL), "not_found");
    await dbError(db.stockPhotos.withdraw("x", { withdrawnBy: "B", withdrawnAt: APPROVAL.reviewedAt }), "not_found");
    await db.stockPhotos.insertPending(photo(ID_A));
    await dbError(db.stockPhotos.approve(ID_A, { ...APPROVAL, reviewedBy: " " }), "invalid_request");
    await dbError(db.stockPhotos.approve(ID_A, { ...APPROVAL, attestation: "" }), "invalid_request");
    await dbError(db.stockPhotos.approve(ID_A, { ...APPROVAL, reviewedAt: "yesterday" }), "invalid_request");
    await dbError(db.stockPhotos.reject(ID_A, { reviewedBy: "", reviewedAt: APPROVAL.reviewedAt }), "invalid_request");
    expect((await db.stockPhotos.getById(ID_A))?.status).toBe("pending");
  });

  it("reject is pending only; withdraw is approved only and keeps the approval record", async () => {
    const { db } = seeded();
    await db.stockPhotos.insertPending(photo(ID_A));
    await db.stockPhotos.insertPending(photo(ID_B));
    await dbError(db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt }), "conflict");
    await db.stockPhotos.approve(ID_A, APPROVAL);
    const withdrawn = await db.stockPhotos.withdraw(ID_A, { withdrawnBy: "Brendan Operator", withdrawnAt: "2026-09-26T09:00:00.000Z" });
    expect(withdrawn).toMatchObject({
      status: "withdrawn",
      reviewedBy: APPROVAL.reviewedBy,
      reviewAttestation: APPROVAL.attestation,
      withdrawnBy: "Brendan Operator",
      withdrawnAt: "2026-09-26T09:00:00.000Z",
    });
    await dbError(db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt }), "conflict");
    await dbError(db.stockPhotos.approve(ID_A, APPROVAL), "conflict");
    const rejected = await db.stockPhotos.reject(ID_B, { reviewedBy: "Brendan Operator", reviewedAt: APPROVAL.reviewedAt });
    expect(rejected).toMatchObject({ status: "rejected", reviewAttestation: null });
    await dbError(db.stockPhotos.withdraw(ID_B, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt }), "conflict");
  });

  it("the withdraw codes are 0020's CHECK list and the stock_photo_removed notice's reason codes, the same three", () => {
    const sql = readFileSync(join(process.cwd(), "supabase/migrations/0020_stock_withdraw_reason.sql"), "utf8");
    const check = /withdraw_reason in \(([^)]*)\)/.exec(sql)?.[1] ?? "";
    const inCheck = [...check.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]).sort();
    expect([...STOCK_WITHDRAW_REASONS].sort()).toEqual(inCheck);
    expect([...STOCK_WITHDRAW_REASONS].sort()).toEqual([...NOTICE_REASONS].sort());
  });

  it("0020: withdraw records the reason code, a non-code writes nothing, no code reads null", async () => {
    const { db } = seeded();
    for (const id of [ID_A, ID_B, ID_C]) {
      await db.stockPhotos.insertPending(photo(id));
      await db.stockPhotos.approve(id, APPROVAL);
    }
    expect((await db.stockPhotos.getById(ID_A))?.withdrawReason).toBeNull();
    for (const reason of ["taste", "Rights_Request", ""]) {
      await dbError(db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason }), "invalid_request");
    }
    expect(await db.stockPhotos.getById(ID_A)).toMatchObject({ status: "approved", withdrawReason: null });
    expect(await db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason: "source_removed" })).toMatchObject({
      status: "withdrawn",
      withdrawReason: "source_removed",
    });
    expect((await db.stockPhotos.getById(ID_A))?.withdrawReason).toBe("source_removed");
    expect((await db.stockPhotos.withdraw(ID_B, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt })).withdrawReason).toBeNull();
    await dbError(db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason: "rights_request" }), "conflict");
    expect((await db.stockPhotos.getById(ID_A))?.withdrawReason).toBe("source_removed");
  });

  it("listApproved is one pack and kind, approved only, ordered by id; listAll is pack, subject, created", async () => {
    const { db, clock: c } = seeded();
    await db.stockPhotos.insertPending(photo(ID_C, { subjectId: "night-sky" }));
    c.advance(1000);
    await db.stockPhotos.insertPending(photo(ID_A));
    c.advance(1000);
    await db.stockPhotos.insertPending(photo(ID_B, { pack: "medical_dental" }));
    for (const id of [ID_A, ID_B, ID_C]) await db.stockPhotos.approve(id, APPROVAL);
    expect((await db.stockPhotos.listApproved("trades_emergency", "atmosphere")).map((r) => r.id)).toEqual([ID_A, ID_C]);
    await db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt });
    expect((await db.stockPhotos.listApproved("trades_emergency", "atmosphere")).map((r) => r.id)).toEqual([ID_C]);
    expect((await db.stockPhotos.listAll()).map((r) => r.id)).toEqual([ID_B, ID_C, ID_A]);
  });
});

describe("fakeDb stockMedia: one tenant's copy of an approved library row", () => {
  async function approvedLibraryRow(db: ReturnType<typeof fakeDb>, id = ID_A) {
    await db.stockPhotos.insertPending(photo(id));
    return db.stockPhotos.approve(id, APPROVAL);
  }

  it("insertFromLibrary copies the record whole, fixes the slot, and is idempotent per tenant and photo", async () => {
    const { db } = seeded();
    const row = await approvedLibraryRow(db);
    const first = await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(row));
    expect(first.inserted).toBe(true);
    expect(first.media).toMatchObject({
      slug: "alpha-drains",
      license: "pexels",
      slot: STOCK_MEDIA_SLOT,
      stockPhotoId: ID_A,
      reviewStatus: "approved",
      reviewedBy: "Brendan Operator",
      termsReadOn: "2026-09-25",
      createdAt: T0.toISOString(),
    });
    const again = await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(row));
    expect(again).toEqual({ inserted: false, media: first.media });
    const other = await db.stockMedia.insertFromLibrary("bravo-heating", mediaFrom(row));
    expect(other.inserted).toBe(true);
    expect(other.media.id).not.toBe(first.media.id);
    expect(db.counts().stockMedia).toBe(2);
  });

  it("refuses an unknown slug, a missing library row, a broken provenance field, and anything but approved", async () => {
    const { db } = seeded();
    const row = await approvedLibraryRow(db);
    await dbError(db.stockMedia.insertFromLibrary("nobody-here", mediaFrom(row)), "not_found");
    const fk = await dbError(db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(row, { stockPhotoId: ID_B })), "constraint");
    expect(fk).toMatchObject({ code: "23503", constraint: "media_stock_photo_id_fkey" });
    for (const patch of [
      { sourceUrl: "https://example.com/x.jpg" },
      { photographerName: " " },
      { termsUrl: "https://www.pexels.com/license/" },
      { storagePath: "owner-photos/x/y.jpg" },
      { sourceSha256: "abc" },
    ] satisfies Partial<StockMediaInsert>[]) {
      const error = await dbError(db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(row, patch)), "constraint");
      expect(error.constraint, JSON.stringify(patch)).toBe("media_pexels_provenance");
    }
    await dbError(db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(row, { reviewStatus: "withdrawn" as never })), "invalid_request");
    expect(db.counts().stockMedia).toBe(0);
  });

  it("listBySlug is that tenant's rows only; an unknown slug is empty", async () => {
    const { db, clock: c } = seeded();
    const a = await approvedLibraryRow(db, ID_A);
    const b = await approvedLibraryRow(db, ID_B);
    await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(b));
    c.advance(1000);
    await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(a));
    await db.stockMedia.insertFromLibrary("bravo-heating", mediaFrom(a));
    const alpha = await db.stockMedia.listBySlug("alpha-drains");
    expect(alpha.map((m) => m.stockPhotoId)).toEqual([ID_B, ID_A]);
    expect(alpha.every((m) => m.slug === "alpha-drains")).toBe(true);
    expect(await db.stockMedia.listBySlug("nobody-here")).toEqual([]);
  });

  it("listForOps crosses tenants for one photo, by slug; markWithdrawn flips approved rows and returns a count only", async () => {
    const { db } = seeded();
    const a = await approvedLibraryRow(db, ID_A);
    const b = await approvedLibraryRow(db, ID_B);
    const bravo = await db.stockMedia.insertFromLibrary("bravo-heating", mediaFrom(a));
    const alpha = await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(a));
    await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(b));
    expect(await db.stockMedia.listForOps({ stockPhotoId: ID_A })).toEqual([
      { slug: "alpha-drains", mediaId: alpha.media.id, reviewStatus: "approved" },
      { slug: "bravo-heating", mediaId: bravo.media.id, reviewStatus: "approved" },
    ]);
    expect(await db.stockMedia.markWithdrawn(ID_A)).toEqual({ updated: 2 });
    expect(await db.stockMedia.markWithdrawn(ID_A)).toEqual({ updated: 0 });
    expect((await db.stockMedia.listForOps({ stockPhotoId: ID_A })).map((r) => r.reviewStatus)).toEqual(["withdrawn", "withdrawn"]);
    expect((await db.stockMedia.listBySlug("alpha-drains")).map((m) => [m.stockPhotoId, m.reviewStatus])).toEqual([
      [ID_A, "withdrawn"],
      [ID_B, "approved"],
    ]);
    expect(await db.stockMedia.listForOps({ stockPhotoId: ID_C })).toEqual([]);
    expect(db.counts().stockMedia).toBe(3);
  });

  it("returns copies: mutating a result reaches nothing stored", async () => {
    const { db } = seeded();
    const row = await approvedLibraryRow(db);
    (row as { altText: string }).altText = "changed";
    expect((await db.stockPhotos.getById(ID_A))?.altText).toBe("Dark storm clouds across the sky.");
    const { media } = await db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom((await db.stockPhotos.getById(ID_A))!));
    (media as { reviewStatus: string }).reviewStatus = "withdrawn";
    expect((await db.stockMedia.listBySlug("alpha-drains"))[0]?.reviewStatus).toBe("approved");
  });
});

describe("the stock pack pattern admits every real pack id (0016)", () => {
  const MIGRATION_0016 = readFileSync(join(process.cwd(), "supabase/migrations/0016_stock_pack_pattern.sql"), "utf8");

  it("every id in PACK_IDS passes STOCK_PACK_PATTERN, professional_b2b included", () => {
    expect(PACK_IDS).toContain("professional_b2b");
    for (const pack of PACK_IDS) expect(STOCK_PACK_PATTERN.test(pack), pack).toBe(true);
  });

  it("the fake inserts a pending row for every real pack id", async () => {
    const { db } = seeded();
    const ids = PACK_IDS.map((_, i) => `00000000-0000-4000-8000-0000000016${String(i).padStart(2, "0")}`);
    for (const [i, pack] of PACK_IDS.entries()) {
      const id = ids[i]!;
      const { inserted, photo: row } = await db.stockPhotos.insertPending(photo(id, { pack, storagePath: `stock-photos/${id}/source.jpg` }));
      expect(inserted, pack).toBe(true);
      expect(row.pack).toBe(pack);
    }
    expect(db.counts().stockPhotos).toBe(PACK_IDS.length);
  });

  it("0016's CHECK is the same pattern as the provider's, and it names the constraint it replaces", () => {
    // Comments stripped, so the reverse (which carries the old pattern) is not read.
    const sql = MIGRATION_0016.split("\n").filter((line) => !line.trimStart().startsWith("--")).join("\n");
    const added = [...sql.matchAll(/add constraint stock_photos_pack_check check \(pack ~ '([^']+)'\)/g)];
    expect(added).toHaveLength(1);
    expect(added[0]![1]).toBe(STOCK_PACK_PATTERN.source);
    expect(sql).toMatch(/drop constraint stock_photos_pack_check,/);
  });
});
