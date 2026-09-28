/**
 * The real `postgresDb().stockPhotos` and `.stockMedia` against migration
 * 0011 on scratch Postgres, through PostgREST 12, the way the live project
 * will serve them. ADR-0020 decisions 3 and 4, INV-29 S3, S4, P3.
 *
 * The platform track's `src/app/_lib/media/stock.pg.test.ts` proves 0011
 * itself and runs its store over an SQL double of these tables (written
 * before this adapter existed); this suite is the adapter's: every method's
 * request shape answered by the real schema, grants and trigger, then the
 * platform's store and CLI run end to end over this adapter and the
 * re-encoding bytes store. Skips loudly without a cluster (see
 * src/app/_lib/testing/scratch-postgres.ts).
 */

import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { runStockCli } from "@/app/_lib/media/stock-cli";
import { stockTablesFrom, type StockTables } from "@/app/_lib/media/stock-tables";
import type { TakedownWiring } from "@/app/_lib/media/stock-takedown-wiring";
import { pexelsDouble } from "@/app/_lib/media/testing";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { finishForStorage } from "../stock/provenance";
import type { StockProvider } from "../stock/types";
import { fakeStockBytesStore } from "../storage/memory";
import { readStockMetadata } from "../storage/reencode";
import { PACK_IDS } from "@/lib/industry/packs";
import { DbError } from "./errors";
import type { StockMediaInsert, StockPhotoInsert, StockPhotoRow } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/stock.pg.test.ts");

const ID_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ID_B = "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const ID_C = "fa0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const APPROVAL = { reviewedBy: "Brendan Operator", reviewedAt: "2026-09-25T13:00:00.000Z", attestation: "I attest bound 3 for Plumbing." };

/**
 * The P3 takedown's wiring for the CLI case, after the platform's own
 * `testWiring` (src/app/_lib/media/stock-cli.test.ts): the library and tenant
 * rows are this adapter's, over scratch Postgres; the served-site store, the
 * operator lookup, the audit and the notice are doubles, with one named live
 * operator. Nothing is served, so every tenant's re-dress reads "nothing served".
 */
function takedownWiring(audit: Array<Record<string, unknown>>): (tables: StockTables) => TakedownWiring {
  return (tables) => ({
    redress: {
      stock: { stockMedia: tables.stockMedia },
      sites: {
        readServed: async () => null,
        promote: async () => ({ outcome: "stale" as const }),
        recordFailure: async () => undefined,
      },
      prospect: async () => null,
      owner: { tables: null as never, review: null as never },
      notice: { subscriptionState: async () => "none", recipient: async () => null, siteLink: async () => "", sender: { send: async () => ({ sent: true as const }) } },
    },
    tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    operatorId: async (name) => (name === "Brendan Operator" ? "op-1" : null),
    audit: (operatorId) => async (entry) => {
      audit.push({ operatorId, ...entry });
      return true;
    },
    ledger: async (id) =>
      audit
        .filter((a) => a.target === id)
        .map((a, i) => ({ action: a.action as string, target: a.target as string, detail: a.detail as never, at: `2026-09-28T00:00:0${i}.000Z` })),
  });
}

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
    license: "pexels",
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
    reviewedAt: row.reviewedAt as string,
    reviewedBy: row.reviewedBy as string,
    ...overrides,
  };
}

async function dbError(run: () => Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

async function tenants(s: ScratchStack, ...slugs: string[]): Promise<void> {
  const orgId = (await s.db.organizations.getIdByName("The North")) as string;
  for (const slug of slugs) await s.db.tenants.insert({ orgId, slug });
}

async function approved(s: ScratchStack, id: string, overrides: Partial<StockPhotoInsert> = {}): Promise<StockPhotoRow> {
  await s.db.stockPhotos.insertPending(photo(id, overrides));
  return s.db.stockPhotos.approve(id, APPROVAL);
}

/** The platform's Pexels double, handing the store real, decodable photo bytes. */
function decodablePexels(bytes: Buffer): StockProvider {
  const inner = pexelsDouble();
  return {
    ...inner,
    async fetchForStorage(candidate) {
      return finishForStorage({ provider: "pexels", candidate, bytes, retrievedAt: new Date("2026-09-25T12:00:00.000Z"), sourceUrl: candidate.fullUrl });
    },
  };
}

describe.skipIf(!config)("postgresDb stock tables on scratch Postgres with 0011", () => {
  const stack = useScratchStack(config);

  it("0016: every real pack id lands, professional_b2b included; a pack starting with a digit or carrying a hyphen is still refused", async () => {
    const s = stack();
    const ids = PACK_IDS.map((_, i) => `00000000-0000-4000-8000-0000000016${String(i).padStart(2, "0")}`);
    for (const [i, pack] of PACK_IDS.entries()) {
      const id = ids[i]!;
      const { inserted } = await s.db.stockPhotos.insertPending(photo(id, { pack, providerPhotoId: `9016${i}`, storagePath: `stock-photos/${id}/source.jpg` }));
      expect(inserted, pack).toBe(true);
    }
    expect(await s.sql("select count(*)::int as n from stock_photos where pack = 'professional_b2b'")).toEqual([{ n: 1 }]);
    // The postgres adapter has no pack check of its own, so these reach the schema's CHECK itself.
    for (const [i, pack] of ["2trades", "trades-emergency", "Trades"].entries()) {
      const id = `00000000-0000-4000-8000-0000000017${String(i).padStart(2, "0")}`;
      const error = await dbError(() => s.db.stockPhotos.insertPending(photo(id, { pack, providerPhotoId: `9017${i}`, storagePath: `stock-photos/${id}/source.jpg` })), "constraint");
      expect(error.constraint, pack).toBe("stock_photos_pack_check");
    }
    const [def] = await s.sql<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'public.stock_photos'::regclass and conname = 'stock_photos_pack_check'",
    );
    expect(def?.def).toContain("^[a-z][a-z0-9_]{1,39}$");
  });

  it("insertPending lands a pending row, is idempotent by (provider, photo, pack), and reads back identically", async () => {
    const s = stack();
    const first = await s.db.stockPhotos.insertPending(photo(ID_A));
    expect(first.inserted).toBe(true);
    expect(first.photo).toMatchObject({ id: ID_A, status: "pending", reviewedAt: null, termsReadOn: "2026-09-25", retrievedAt: "2026-09-25T11:00:00.000Z" });
    const again = await s.db.stockPhotos.insertPending(photo(ID_B, { providerPhotoId: first.photo.providerPhotoId }));
    expect(again).toEqual({ inserted: false, photo: first.photo });
    expect(await s.db.stockPhotos.getById(ID_A)).toEqual(first.photo);
    expect(await s.db.stockPhotos.findByProviderPhoto("pexels", first.photo.providerPhotoId, "trades_emergency")).toEqual(first.photo);
    expect(await s.db.stockPhotos.getById(ID_B)).toBeNull();
    expect(await s.sql("select count(*)::int as n from stock_photos")).toEqual([{ n: 1 }]);
  });

  it("0011's CHECKs refuse through the adapter by constraint name; provider fake never leaves the process", async () => {
    const s = stack();
    for (const [patch, constraint] of [
      [{ width: 1920, height: 1280 }, "stock_photos_floors"],
      [{ storagePath: `stock-photos/${ID_B}/source.jpg` }, "stock_photos_storage_under_own_id"],
      [{ sourceUrl: "https://www.pexels.com/x.jpeg" }, "stock_photos_source_url_check"],
      [{ licenseName: "Unsplash License" }, "stock_photos_license_name_check"],
    ] as const) {
      const error = await dbError(() => s.db.stockPhotos.insertPending(photo(ID_A, patch)), "constraint");
      expect(error.constraint).toBe(constraint);
    }
    await dbError(() => s.db.stockPhotos.insertPending(photo(ID_A, { provider: "fake" })), "invalid_request");
    expect(await s.sql("select count(*)::int as n from stock_photos")).toEqual([{ n: 0 }]);
  });

  it("the review moves run under 0011's column grants and trigger: not_found, conflict, and a withdrawal keeps the approval", async () => {
    const s = stack();
    await dbError(() => s.db.stockPhotos.approve(ID_A, APPROVAL), "not_found");
    await s.db.stockPhotos.insertPending(photo(ID_A));
    await s.db.stockPhotos.insertPending(photo(ID_B));
    await dbError(() => s.db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt }), "conflict");
    const a = await s.db.stockPhotos.approve(ID_A, APPROVAL);
    expect(a).toMatchObject({ status: "approved", reviewedBy: APPROVAL.reviewedBy, reviewedAt: APPROVAL.reviewedAt, reviewAttestation: APPROVAL.attestation });
    await dbError(() => s.db.stockPhotos.approve(ID_A, APPROVAL), "conflict");
    await dbError(() => s.db.stockPhotos.reject(ID_A, APPROVAL), "conflict");
    const w = await s.db.stockPhotos.withdraw(ID_A, { withdrawnBy: "Brendan Operator", withdrawnAt: "2026-09-26T09:00:00.000Z" });
    expect(w).toMatchObject({ status: "withdrawn", reviewedBy: APPROVAL.reviewedBy, reviewAttestation: APPROVAL.attestation, withdrawnAt: "2026-09-26T09:00:00.000Z" });
    const r = await s.db.stockPhotos.reject(ID_B, { reviewedBy: "Brendan Operator", reviewedAt: APPROVAL.reviewedAt });
    expect(r).toMatchObject({ status: "rejected", reviewAttestation: null });
    await dbError(() => s.db.stockPhotos.approve(ID_B, { ...APPROVAL, reviewedBy: " " }), "invalid_request");
    const [row] = await s.sql<{ status: string; withdrawn_by: string | null }>(`select status, withdrawn_by from stock_photos where id = '${ID_A}'`);
    expect(row).toEqual({ status: "withdrawn", withdrawn_by: "Brendan Operator" });
  });

  it("0020: withdraw writes each reason code and reads it back; a non-code writes nothing; no code reads null; the CHECKs hold", async () => {
    const s = stack();
    const ids = [ID_A, ID_B, ID_C];
    const codes = ["broke_photo_rules", "rights_request", "source_removed"] as const;
    for (const id of ids) await approved(s, id);
    expect((await s.db.stockPhotos.getById(ID_A))?.withdrawReason).toBeNull();
    for (const bad of ["taste", "Rights_Request", "", "the photographer emailed us"]) {
      await dbError(() => s.db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason: bad }), "invalid_request");
    }
    expect(await s.sql(`select status, withdraw_reason from stock_photos where id = '${ID_A}'`)).toEqual([{ status: "approved", withdraw_reason: null }]);
    for (const [i, id] of ids.entries()) {
      const w = await s.db.stockPhotos.withdraw(id, { withdrawnBy: "Brendan Operator", withdrawnAt: APPROVAL.reviewedAt, reason: codes[i] });
      expect(w).toMatchObject({ status: "withdrawn", withdrawReason: codes[i] });
      expect((await s.db.stockPhotos.getById(id))?.withdrawReason).toBe(codes[i]);
    }
    expect((await s.db.stockPhotos.listAll()).map((r) => r.withdrawReason).sort()).toEqual([...codes].sort());
    // Write-once by 0011's guard: a withdrawn row has no move left.
    await dbError(() => s.db.stockPhotos.withdraw(ID_A, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason: "source_removed" }), "conflict");
    // The CHECKs, as the table owner: no free text, and only on a withdrawn row.
    await expect(s.sqlAs("postgres", `update stock_photos set withdraw_reason = 'taste' where id = '${ID_A}';`)).rejects.toThrow();
    await s.db.stockPhotos.insertPending(photo("1b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d", { providerPhotoId: "4411223" }));
    await expect(
      s.sqlAs("postgres", "update stock_photos set withdraw_reason = 'rights_request' where id = '1b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d';"),
    ).rejects.toThrow();
  });

  it("a withdraw with no code, as every caller before 0020 made it, still lands and reads null", async () => {
    const s = stack();
    await approved(s, ID_A);
    const w = await s.db.stockPhotos.withdraw(ID_A, { withdrawnBy: "Brendan Operator", withdrawnAt: APPROVAL.reviewedAt });
    expect(w.withdrawReason).toBeNull();
    expect(await s.sql(`select withdraw_reason from stock_photos where id = '${ID_A}'`)).toEqual([{ withdraw_reason: null }]);
  });

  it("listApproved and listAll order as the fake does", async () => {
    const s = stack();
    await approved(s, ID_C, { subjectId: "night-sky" });
    await approved(s, ID_A);
    await approved(s, ID_B, { pack: "medical_dental" });
    expect((await s.db.stockPhotos.listApproved("trades_emergency", "atmosphere")).map((r) => r.id)).toEqual([ID_A, ID_C]);
    expect((await s.db.stockPhotos.listAll()).map((r) => r.id)).toEqual([ID_B, ID_C, ID_A]);
  });

  it("insertFromLibrary writes a row media_pexels_provenance accepts, idempotent per tenant, with consent null and the stock slot", async () => {
    const s = stack();
    await tenants(s, "alpha-drains", "bravo-heating");
    const lib = await approved(s, ID_A);
    const first = await s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib));
    expect(first.inserted).toBe(true);
    expect(first.media).toMatchObject({ slug: "alpha-drains", license: "pexels", slot: "stock:atmosphere", stockPhotoId: ID_A, reviewStatus: "approved" });
    expect(await s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib))).toEqual({ inserted: false, media: first.media });
    expect((await s.db.stockMedia.insertFromLibrary("bravo-heating", mediaFrom(lib))).inserted).toBe(true);
    const [row] = await s.sql<Record<string, unknown>>(`select slot, consent_grant_id, review_status, license from media where id = '${first.media.id}'`);
    expect(row).toEqual({ slot: "stock:atmosphere", consent_grant_id: null, review_status: "approved", license: "pexels" });
    expect(await s.db.stockMedia.listBySlug("alpha-drains")).toEqual([first.media]);
  });

  it("insertFromLibrary refuses an unknown slug, a missing library row, a broken provenance field and licence fake", async () => {
    const s = stack();
    await tenants(s, "alpha-drains");
    const lib = await approved(s, ID_A);
    await dbError(() => s.db.stockMedia.insertFromLibrary("nobody-here", mediaFrom(lib)), "not_found");
    // A path under the missing row's own id passes 0017's path bound, so only the FK can refuse.
    const fk = await dbError(
      () =>
        s.db.stockMedia.insertFromLibrary(
          "alpha-drains",
          mediaFrom(lib, { stockPhotoId: ID_B, storagePath: lib.storagePath.replace(ID_A, ID_B) }),
        ),
      "constraint",
    );
    expect(fk).toMatchObject({ code: "23503", constraint: "media_stock_photo_id_fkey" });
    // A path left under another row's id is refused by 0017 (GG-H1) before the FK is reached.
    const bound = await dbError(() => s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib, { stockPhotoId: ID_B })), "constraint");
    expect(bound).toMatchObject({ code: "23514", constraint: "media_stock_path_bound" });
    const check = await dbError(() => s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib, { sourceUrl: "https://example.com/x.jpg" })), "constraint");
    expect(check).toMatchObject({ code: "23514", constraint: "media_pexels_provenance" });
    await dbError(() => s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib, { license: "fake" })), "invalid_request");
    expect(await s.sql("select count(*)::int as n from media")).toEqual([{ n: 0 }]);
  });

  it("concurrent placements of one photo for one tenant land exactly one row; every caller gets it", async () => {
    const s = stack();
    await tenants(s, "alpha-drains");
    const lib = await approved(s, ID_A);
    const results = await Promise.all(Array.from({ length: 12 }, () => s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(lib))));
    expect(results.filter((r) => r.inserted).length).toBe(1);
    expect(new Set(results.map((r) => r.media.id)).size).toBe(1);
    expect(await s.sql("select count(*)::int as n from media")).toEqual([{ n: 1 }]);
  });

  it("listBySlug is one tenant's; listForOps crosses tenants for one photo by slug; markWithdrawn counts and leaves the library row", async () => {
    const s = stack();
    await tenants(s, "alpha-drains", "bravo-heating");
    const a = await approved(s, ID_A);
    const b = await approved(s, ID_B);
    const bravo = await s.db.stockMedia.insertFromLibrary("bravo-heating", mediaFrom(a));
    const alpha = await s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(a));
    await s.db.stockMedia.insertFromLibrary("alpha-drains", mediaFrom(b));
    expect((await s.db.stockMedia.listBySlug("alpha-drains")).map((m) => m.stockPhotoId)).toEqual([ID_A, ID_B]);
    expect((await s.db.stockMedia.listBySlug("bravo-heating")).map((m) => m.id)).toEqual([bravo.media.id]);
    expect(await s.db.stockMedia.listBySlug("nobody-here")).toEqual([]);
    expect(await s.db.stockMedia.listForOps({ stockPhotoId: ID_A })).toEqual([
      { slug: "alpha-drains", mediaId: alpha.media.id, reviewStatus: "approved" },
      { slug: "bravo-heating", mediaId: bravo.media.id, reviewStatus: "approved" },
    ]);
    expect(await s.db.stockMedia.markWithdrawn(ID_A)).toEqual({ updated: 2 });
    expect(await s.db.stockMedia.markWithdrawn(ID_A)).toEqual({ updated: 0 });
    expect((await s.db.stockMedia.listForOps({ stockPhotoId: ID_A })).map((r) => r.reviewStatus)).toEqual(["withdrawn", "withdrawn"]);
    expect((await s.db.stockMedia.listBySlug("alpha-drains")).map((m) => m.reviewStatus)).toEqual(["withdrawn", "approved"]);
    expect((await s.db.stockPhotos.getById(ID_A))?.status).toBe("approved");
  });

  it(
    "the platform's CLI end to end over this adapter and the re-encoding store: fetch, approve, reject, place, withdraw",
    async () => {
      const s = stack();
      await tenants(s, "alpha-drains", "bravo-heating");
      const tables = stockTablesFrom(s.db);
      const bytes = fakeStockBytesStore({ pagePrefix: "https://www.pexels.com/" });
      const jpeg = await sharp({ create: { width: 2400, height: 1600, channels: 3, background: { r: 70, g: 90, b: 110 } } }).jpeg().toBuffer();
      const out: string[] = [];
      const err: string[] = [];
      const audit: Array<Record<string, unknown>> = [];
      const run = (argv: string[]) =>
        runStockCli(argv, { out: (l) => out.push(l), err: (l) => err.push(l) }, {
          env: { PEXELS_API_KEY: "test-key-never-printed", NODE_ENV: "production" },
          tables: () => tables,
          bytes: () => bytes,
          provider: () => decodablePexels(jpeg),
          tenantsUsing: tenantsUsingStockPhotoForOps,
          takedown: takedownWiring(audit),
          now: () => new Date("2026-09-25T15:00:00.000Z"),
        });

      expect(await run(["fetch", "trades_emergency", "storm-clouds", "--count", "2"])).toBe(0);
      expect(out).toContain("  stored pending 2");
      const rows = await tables.stockPhotos.listAll();
      expect(rows.map((r) => r.status)).toEqual(["pending", "pending"]);
      // Bytes first, row last: every row's master and six variants are stored, each credited from the row.
      for (const row of rows) {
        const master = bytes.get(row.storagePath);
        expect(master).not.toBeNull();
        const meta = await readStockMetadata(master!);
        expect([meta.photographerName, meta.pageUrl]).toEqual([row.photographerName, row.providerPageUrl]);
      }
      expect(bytes.objects.size).toBe(14);

      const [first, second] = rows as [StockPhotoRow, StockPhotoRow];
      expect(await run(["approve", first.id, "--operator", "Brendan Operator", "--attest"])).toBe(0);
      expect(await run(["reject", second.id, "--operator", "Brendan Operator"])).toBe(0);
      expect(await run(["approve", second.id, "--operator", "Brendan Operator", "--attest"])).toBe(1);

      const { placeStockPhoto } = await import("@/app/_lib/media/stock-store");
      await placeStockPhoto("alpha-drains", first.id, { tables, env: { NODE_ENV: "production" } });
      await placeStockPhoto("bravo-heating", first.id, { tables, env: { NODE_ENV: "production" } });

      out.length = 0;
      // SR1: the withdraw carries its code, and the adapter records it on the library row (0020).
      expect(await run(["withdraw", first.id, "--operator", "Brendan Operator", "--reason", "rights_request"])).toBe(0);
      expect(out).toContain(`  withdrawn      ${first.id} (rights_request)`);
      expect(out).toContain("  tenants using  2");
      // Each tenant line carries its re-dress outcome after the slug.
      expect(out.some((l) => l.startsWith("    alpha-drains"))).toBe(true);
      expect(out.some((l) => l.startsWith("    bravo-heating"))).toBe(true);
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ operatorId: "op-1", action: "stock.withdraw", target: first.id, detail: { reason: "rights_request" } });
      expect(await s.sql(`select withdraw_reason from stock_photos where id = '${first.id}'`)).toEqual([{ withdraw_reason: "rights_request" }]);
      expect((await tables.stockPhotos.getById(first.id))?.withdrawReason).toBe("rights_request");
      expect(err.join("\n")).not.toMatch(/NotWired/);
      const statuses = await s.sql<{ status: string }>("select status from stock_photos order by status");
      expect(statuses.map((r) => r.status)).toEqual(["rejected", "withdrawn"]);
      const media = await s.sql<{ review_status: string }>("select review_status from media");
      expect(media.map((r) => r.review_status)).toEqual(["withdrawn", "withdrawn"]);
      expect([...out, ...err].join("\n")).not.toContain("test-key-never-printed");
    },
    120_000,
  );
});
