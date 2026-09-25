import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { DbError } from "@/lib/providers/db";
import { tenantsUsingStockPhotoForOps } from "@/app/_lib/ops/stock";
import { STOCK_MEDIA_SLOT, type StockMediaRow, type StockPhotoRow, type StockTables } from "./stock-tables";
import { approveStockPhotos, fetchStockCandidates, placeStockPhoto, rejectStockPhotos, withdrawStockPhotos } from "./stock-store";
import { memoryBytesStore, pexelsDouble } from "./testing";

// Scratch Postgres: migration 0011 (ADR-0020 decision 4, INV-29 S3 and S4)
// proven by insert attempt, its reversal, its guard, and the stock store's
// rows landing through it. See src/app/_lib/testing/scratch-postgres.ts; the
// stack applies every migration in order, 0011 included. Skips loudly
// without a cluster.
//
// The store runs here over `sqlStockTables`, a test-only implementation of
// the Db additions in stock-tables.ts written in SQL, because the db provider
// does not carry them yet (the join point). Writes go through psql as
// service_role, so 0011's grants are exercised along with its CHECKs and
// trigger; reads run as the superuser.

const config = requireScratchOrAnnounceSkip("media/stock.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0011_stock_photos.sql"), "utf8");

/** The reversal SQL, exactly as the migration's reverse block states it. */
function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const q = (v: string | number | null | undefined): string =>
  v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`;

const iso = (v: unknown): string | null => (v === null || v === undefined ? null : new Date(String(v)).toISOString());

/** Takes a thunk, not a promise, so the call is awaited where it is made (store-await.test.ts). */
async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

// --------------------------------------------------------- the SQL tables

type PhotoDbRow = Record<string, unknown>;

function photoFrom(r: PhotoDbRow): StockPhotoRow {
  return {
    id: String(r.id),
    provider: r.provider as StockPhotoRow["provider"],
    providerPhotoId: String(r.provider_photo_id),
    pack: String(r.pack),
    subjectId: String(r.subject_id),
    kind: "atmosphere",
    altText: String(r.alt_text),
    contentType: r.content_type as StockPhotoRow["contentType"],
    width: Number(r.width),
    height: Number(r.height),
    providerPageUrl: String(r.provider_page_url),
    photographerName: String(r.photographer_name),
    photographerUrl: String(r.photographer_url),
    licenseName: String(r.license_name),
    termsUrl: String(r.terms_url),
    termsVersion: String(r.terms_version),
    termsReadOn: String(r.terms_read_on),
    retrievedAt: iso(r.retrieved_at) as string,
    sourceUrl: String(r.source_url),
    sourceSha256: String(r.source_sha256),
    storagePath: String(r.storage_path),
    status: r.status as StockPhotoRow["status"],
    reviewedAt: iso(r.reviewed_at),
    reviewedBy: (r.reviewed_by as string | null) ?? null,
    reviewAttestation: (r.review_attestation as string | null) ?? null,
    withdrawnAt: iso(r.withdrawn_at),
    withdrawnBy: (r.withdrawn_by as string | null) ?? null,
    createdAt: iso(r.created_at) as string,
  };
}

function sqlStockTables(stack: ScratchStack): StockTables {
  const one = async (where: string) => {
    const rows = await stack.sql<PhotoDbRow>(`select * from stock_photos where ${where}`);
    return rows[0] ? photoFrom(rows[0]) : null;
  };
  const move = async (id: string, from: string, set: string) => {
    const row = await one(`id = ${q(id)}`);
    if (!row) throw new DbError("not_found", "stockPhotos.review");
    if (row.status !== from) throw new DbError("conflict", "stockPhotos.review");
    await stack.sqlAs("service_role", `update stock_photos set ${set} where id = ${q(id)};`);
    return (await one(`id = ${q(id)}`)) as StockPhotoRow;
  };
  const mediaFrom = async (where: string): Promise<StockMediaRow[]> => {
    const rows = await stack.sql<Record<string, unknown>>(
      `select m.*, t.slug from media m join tenants t on t.id = m.tenant_id where m.license = 'pexels' and ${where} order by m.created_at, m.id`,
    );
    return rows.map((r) => ({
      id: String(r.id),
      tenantId: String(r.tenant_id),
      slug: String(r.slug),
      license: "pexels",
      slot: STOCK_MEDIA_SLOT,
      stockPhotoId: String(r.stock_photo_id),
      storagePath: String(r.storage_path),
      altText: String(r.alt_text),
      attribution: (r.attribution as string | null) ?? null,
      providerPhotoId: String(r.provider_photo_id),
      providerPageUrl: String(r.provider_page_url),
      photographerName: String(r.photographer_name),
      photographerUrl: String(r.photographer_url),
      licenseName: String(r.license_name),
      termsUrl: String(r.terms_url),
      termsVersion: String(r.terms_version),
      termsReadOn: String(r.terms_read_on),
      retrievedAt: iso(r.retrieved_at) as string,
      sourceUrl: String(r.source_url),
      sourceSha256: String(r.source_sha256),
      reviewStatus: r.review_status as StockMediaRow["reviewStatus"],
      reviewedAt: iso(r.reviewed_at) as string,
      reviewedBy: String(r.reviewed_by),
      createdAt: iso(r.created_at) as string,
    }));
  };

  return {
    stockPhotos: {
      async insertPending(i) {
        const existing = await one(`provider = ${q(i.provider)} and provider_photo_id = ${q(i.providerPhotoId)} and pack = ${q(i.pack)}`);
        if (existing) return { inserted: false, photo: existing };
        await stack.sqlAs(
          "service_role",
          `insert into stock_photos (id, provider, provider_photo_id, pack, subject_id, kind, alt_text, content_type, width, height,
             provider_page_url, photographer_name, photographer_url, license_name, terms_url, terms_version, terms_read_on,
             retrieved_at, source_url, source_sha256, storage_path)
           values (${[i.id, i.provider, i.providerPhotoId, i.pack, i.subjectId, i.kind, i.altText, i.contentType].map(q).join(", ")},
             ${i.width}, ${i.height},
             ${[i.providerPageUrl, i.photographerName, i.photographerUrl, i.licenseName, i.termsUrl, i.termsVersion, i.termsReadOn, i.retrievedAt, i.sourceUrl, i.sourceSha256, i.storagePath].map(q).join(", ")});`,
        );
        return { inserted: true, photo: (await one(`id = ${q(i.id)}`)) as StockPhotoRow };
      },
      getById: (id) => one(`id = ${q(id)}`),
      findByProviderPhoto: (provider, id, pack) => one(`provider = ${q(provider)} and provider_photo_id = ${q(id)} and pack = ${q(pack)}`),
      approve: (id, a) =>
        move(id, "pending", `status = 'approved', reviewed_by = ${q(a.reviewedBy)}, reviewed_at = ${q(a.reviewedAt)}, review_attestation = ${q(a.attestation)}`),
      reject: (id, r) => move(id, "pending", `status = 'rejected', reviewed_by = ${q(r.reviewedBy)}, reviewed_at = ${q(r.reviewedAt)}`),
      withdraw: (id, w) => move(id, "approved", `status = 'withdrawn', withdrawn_by = ${q(w.withdrawnBy)}, withdrawn_at = ${q(w.withdrawnAt)}`),
      async listApproved(pack, kind) {
        return (await stack.sql<PhotoDbRow>(`select * from stock_photos where pack = ${q(pack)} and kind = ${q(kind)} and status = 'approved' order by id`)).map(photoFrom);
      },
      async listAll() {
        return (await stack.sql<PhotoDbRow>("select * from stock_photos order by pack, subject_id, created_at")).map(photoFrom);
      },
    },
    stockMedia: {
      async insertFromLibrary(slug, m) {
        const [tenant] = await stack.sql<{ id: string }>(`select id from tenants where slug = ${q(slug)}`);
        if (!tenant) throw new DbError("not_found", "stockMedia.insertFromLibrary");
        const existing = await mediaFrom(`m.tenant_id = ${q(tenant.id)} and m.provider_photo_id = ${q(m.providerPhotoId)}`);
        if (existing[0]) return { inserted: false, media: existing[0] };
        await stack.sqlAs(
          "service_role",
          `insert into media (tenant_id, storage_path, alt_text, license, attribution, slot, stock_photo_id, provider_photo_id,
             provider_page_url, photographer_name, photographer_url, license_name, terms_url, terms_version, terms_read_on,
             retrieved_at, source_url, source_sha256, review_status, reviewed_at, reviewed_by, consent_grant_id)
           values (${[tenant.id, m.storagePath, m.altText, m.license, m.attribution, STOCK_MEDIA_SLOT, m.stockPhotoId, m.providerPhotoId,
             m.providerPageUrl, m.photographerName, m.photographerUrl, m.licenseName, m.termsUrl, m.termsVersion, m.termsReadOn,
             m.retrievedAt, m.sourceUrl, m.sourceSha256, m.reviewStatus, m.reviewedAt, m.reviewedBy].map(q).join(", ")}, null);`,
        );
        const [row] = await mediaFrom(`m.tenant_id = ${q(tenant.id)} and m.provider_photo_id = ${q(m.providerPhotoId)}`);
        return { inserted: true, media: row as StockMediaRow };
      },
      listBySlug: (slug) => mediaFrom(`t.slug = ${q(slug)}`),
      async listForOps({ stockPhotoId }) {
        const rows = await mediaFrom(`m.stock_photo_id = ${q(stockPhotoId)}`);
        return rows.map((r) => ({ slug: r.slug, mediaId: r.id, reviewStatus: r.reviewStatus })).sort((a, b) => a.slug.localeCompare(b.slug));
      },
      async markWithdrawn(stockPhotoId) {
        const before = await mediaFrom(`m.stock_photo_id = ${q(stockPhotoId)} and m.review_status = 'approved'`);
        await stack.sqlAs("service_role", `update media set review_status = 'withdrawn' where stock_photo_id = ${q(stockPhotoId)} and review_status = 'approved';`);
        return { updated: before.length };
      },
    },
  };
}

// --------------------------------------------------------------- fixtures

const PHOTO_ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const SHA = "c".repeat(64);

function photoInsertSql(overrides: Record<string, string | number | null> = {}): string {
  const cols: Record<string, string | number | null> = {
    id: PHOTO_ID,
    provider: "pexels",
    provider_photo_id: "2014422",
    pack: "trades_emergency",
    subject_id: "storm-clouds",
    alt_text: "Dark storm clouds across the sky.",
    content_type: "image/jpeg",
    width: 3000,
    height: 2000,
    provider_page_url: "https://www.pexels.com/photo/2014422/",
    photographer_name: "A Photographer",
    photographer_url: "https://www.pexels.com/@a",
    license_name: "Pexels License",
    terms_url: "https://www.pexels.com/terms-of-service/",
    terms_version: "Last updated: November 15th, 2024",
    terms_read_on: "2026-09-25",
    retrieved_at: "2026-09-25T12:00:00Z",
    source_url: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
    source_sha256: SHA,
    storage_path: `stock-photos/${PHOTO_ID}/source.jpg`,
    ...overrides,
  };
  const names = Object.keys(cols);
  return `insert into stock_photos (${names.join(", ")}) values (${names.map((n) => q(cols[n])).join(", ")});`;
}

async function tenantId(stack: ScratchStack, slug: string): Promise<string> {
  const orgId = await stack.db.organizations.getIdByName("The North");
  const { tenant } = await stack.db.tenants.insert({ orgId: orgId as string, slug });
  return tenant.id;
}

async function mediaGrant(stack: ScratchStack, tenant: string): Promise<{ id: string }> {
  await stack.sqlAs(
    "postgres",
    `insert into consent_grants (tenant_id, class, granted_by, method, evidence) values (${q(tenant)}, 'media', 'owner', 'publish_flow', 'x');`,
  );
  const [grant] = await stack.sql<{ id: string }>(`select id from consent_grants where tenant_id = ${q(tenant)}`);
  return grant as { id: string };
}

async function approvedPhoto(stack: ScratchStack): Promise<void> {
  await stack.sqlAs("service_role", photoInsertSql());
  await stack.sqlAs(
    "service_role",
    `update stock_photos set status = 'approved', reviewed_by = 'Brendan Operator', reviewed_at = now(), review_attestation = 'attested' where id = ${q(PHOTO_ID)};`,
  );
}

function mediaInsertSql(tenant: string, overrides: Record<string, string | number | null> = {}): string {
  const cols: Record<string, string | number | null> = {
    tenant_id: tenant,
    storage_path: `stock-photos/${PHOTO_ID}/source.jpg`,
    alt_text: "Dark storm clouds across the sky.",
    license: "pexels",
    slot: "stock:atmosphere",
    stock_photo_id: PHOTO_ID,
    provider_photo_id: "2014422",
    provider_page_url: "https://www.pexels.com/photo/2014422/",
    photographer_name: "A Photographer",
    photographer_url: "https://www.pexels.com/@a",
    license_name: "Pexels License",
    terms_url: "https://www.pexels.com/terms-of-service/",
    terms_version: "Last updated: November 15th, 2024",
    terms_read_on: "2026-09-25",
    retrieved_at: "2026-09-25T12:00:00Z",
    source_url: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
    source_sha256: SHA,
    review_status: "approved",
    reviewed_at: "2026-09-25T13:00:00Z",
    reviewed_by: "Brendan Operator",
    consent_grant_id: null,
    ...overrides,
  };
  const names = Object.keys(cols);
  return `insert into media (${names.join(", ")}) values (${names.map((n) => q(cols[n])).join(", ")});`;
}

// ------------------------------------------------------------------ tests

describe.skipIf(!config)("migration 0011 on scratch Postgres", () => {
  const stack = useScratchStack(config);

  it("applied: the four named CHECKs, the library table, RLS with no policies, and exactly the narrowed grants", async () => {
    const s = stack();
    const cons = (await s.sql<{ conname: string }>("select conname from pg_constraint where conrelid = 'media'::regclass")).map((r) => r.conname);
    expect(cons).toEqual(
      expect.arrayContaining(["media_pexels_provenance", "media_owner_upload_has_grant", "media_stock_slot", "media_stock_pexels_only"]),
    );
    const [rls] = await s.sql<{ relrowsecurity: boolean }>("select relrowsecurity from pg_class where oid = 'stock_photos'::regclass");
    expect(rls?.relrowsecurity).toBe(true);
    expect(await s.sql("select 1 from pg_policies where tablename = 'stock_photos'")).toEqual([]);
    const grants = await s.sql<{ grantee: string; privilege_type: string }>(
      "select grantee, privilege_type from information_schema.role_table_grants where table_name = 'stock_photos' and grantee <> 'postgres' order by 1, 2",
    );
    expect(grants).toEqual([
      { grantee: "service_role", privilege_type: "INSERT" },
      { grantee: "service_role", privilege_type: "SELECT" },
    ]);
    const columns = await s.sql<{ column_name: string }>(
      "select column_name from information_schema.column_privileges where table_name = 'stock_photos' and grantee = 'service_role' and privilege_type = 'UPDATE' order by 1",
    );
    expect(columns.map((c) => c.column_name)).toEqual(["review_attestation", "reviewed_at", "reviewed_by", "status", "withdrawn_at", "withdrawn_by"]);
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, "select 1 from stock_photos;"))).toMatch(/permission denied/);
    }
  });

  it("media_pexels_provenance: a complete pexels row inserts, and each missing or wrong field refuses (S3)", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s);
    await s.sqlAs("service_role", mediaInsertSql(tenant));
    await s.sqlAs("postgres", "delete from media;");

    const broken: Record<string, string | null>[] = [
      { provider_photo_id: null },
      { provider_photo_id: "  " },
      { provider_page_url: null },
      { provider_page_url: "https://example.com/photo/1/" },
      { photographer_name: null },
      { photographer_url: "https://unsplash.com/@a" },
      { license_name: "Unsplash License" },
      { license_name: null },
      { terms_url: "https://www.pexels.com/license/" },
      { terms_version: "" },
      { source_url: "https://www.pexels.com/photo/2014422.jpeg" },
      { source_sha256: "C".repeat(64) },
      { source_sha256: "abc" },
      { terms_read_on: null },
      { retrieved_at: null },
      { review_status: "pending" },
      { review_status: "rejected" },
      { review_status: null },
      { reviewed_at: null },
      { reviewed_by: " " },
      { stock_photo_id: null },
      { storage_path: "owner-photos/x/y.jpg" },
    ];
    for (const patch of broken) {
      const message = await rejects(() => s.sqlAs("service_role", mediaInsertSql(tenant, patch)));
      expect(message, JSON.stringify(patch)).toContain("media_pexels_provenance");
    }
    // consent_grant_id: a stock row never borrows an owner's grant.
    const grant = await mediaGrant(s, tenant);
    expect(await rejects(() => s.sqlAs("service_role", mediaInsertSql(tenant, { consent_grant_id: grant.id })))).toContain("media_pexels_provenance");
  });

  it("media_owner_upload_has_grant: an owner upload without a grant refuses; with one it inserts", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    const owner = (grant: string | null) =>
      `insert into media (tenant_id, storage_path, alt_text, license, exif_stripped, slot, consent_grant_id)
       values (${q(tenant)}, 'owner-photos/a/b.jpg', 'The crew at work.', 'owner_upload', true, 'crew', ${q(grant)});`;
    expect(await rejects(() => s.sqlAs("service_role", owner(null)))).toContain("media_owner_upload_has_grant");
    const grant = await mediaGrant(s, tenant);
    await s.sqlAs("service_role", owner(grant.id));
  });

  it("media_stock_slot: pexels needs a stock: slot, and nothing else may take one (bound 1)", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s);
    for (const slot of [null, "hero", "crew"]) {
      expect(await rejects(() => s.sqlAs("service_role", mediaInsertSql(tenant, { slot })))).toContain("media_stock_slot");
    }
    const generated = (slot: string | null) =>
      `insert into media (tenant_id, storage_path, alt_text, license, slot) values (${q(tenant)}, 'x/y.png', 'A pattern.', 'generated', ${q(slot)});`;
    expect(await rejects(() => s.sqlAs("service_role", generated("stock:atmosphere")))).toContain("media_stock_slot");
    await s.sqlAs("service_role", generated(null));
  });

  it("media_stock_pexels_only: unsplash and licensed_stock refuse", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    for (const license of ["unsplash", "licensed_stock"]) {
      const message = await rejects(() => 
        s.sqlAs("service_role", `insert into media (tenant_id, storage_path, alt_text, license) values (${q(tenant)}, 'x/y.jpg', 'Sky.', ${q(license)});`),
      );
      expect(message).toContain("media_stock_pexels_only");
    }
    // `stock` and `fake` were never licence values and still are not (0001's CHECK).
    for (const license of ["stock", "fake"]) {
      const message = await rejects(() => 
        s.sqlAs("service_role", `insert into media (tenant_id, storage_path, alt_text, license) values (${q(tenant)}, 'x/y.jpg', 'Sky.', ${q(license)});`),
      );
      expect(message).toContain("media_license_check");
    }
  });

  it("one tenant never carries the same Pexels photo twice", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s);
    await s.sqlAs("service_role", mediaInsertSql(tenant));
    expect(await rejects(() => s.sqlAs("service_role", mediaInsertSql(tenant)))).toContain("media_pexels_one_per_tenant");
  });

  it("stock_photos: fake, off-floor and wrong-host rows refuse; an insert cannot approve; provenance cannot change; delete refuses (S4)", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("service_role", photoInsertSql({ provider: "fake" })))).toContain("stock_photos_pexels_only");
    expect(await rejects(() => s.sqlAs("service_role", photoInsertSql({ width: 1920, height: 1280 })))).toContain("stock_photos_floors");
    expect(await rejects(() => s.sqlAs("service_role", photoInsertSql({ width: 3000, height: 3000 })))).toContain("stock_photos_floors");
    expect(await rejects(() => s.sqlAs("service_role", photoInsertSql({ source_url: "https://www.pexels.com/x.jpg" })))).toContain("source_url");
    expect(await rejects(() => s.sqlAs("service_role", photoInsertSql({ storage_path: "stock-photos/00000000-0000-4000-8000-000000000000/x.jpg" })))).toContain(
      "stock_photos_storage_under_own_id",
    );
    // No auto-approve: an insert born approved refuses, even as the owner.
    const bornApproved = photoInsertSql({ status: "approved", reviewed_by: "Bot", reviewed_at: "2026-09-25T00:00:00Z", review_attestation: "x" });
    expect(await rejects(() => s.sqlAs("postgres", bornApproved))).toContain("approval is a separate named act");

    await s.sqlAs("service_role", photoInsertSql());
    // Approval without who or attestation refuses.
    expect(await rejects(() => s.sqlAs("service_role", `update stock_photos set status = 'approved' where id = ${q(PHOTO_ID)};`))).toContain(
      "stock_photos_review_fields",
    );
    // service_role cannot touch a provenance column (privilege), and the owner is stopped by the trigger.
    expect(await rejects(() => s.sqlAs("service_role", `update stock_photos set source_sha256 = ${q("d".repeat(64))} where id = ${q(PHOTO_ID)};`))).toMatch(
      /permission denied/,
    );
    expect(await rejects(() => s.sqlAs("postgres", `update stock_photos set photographer_name = 'Someone Else' where id = ${q(PHOTO_ID)};`))).toContain(
      "provenance columns are immutable",
    );
    // pending to withdrawn skips review.
    expect(
      await rejects(() => 
        s.sqlAs("service_role", `update stock_photos set status = 'withdrawn', withdrawn_by = 'B', withdrawn_at = now() where id = ${q(PHOTO_ID)};`),
      ),
    ).toContain("not a permitted move");
    await s.sqlAs(
      "service_role",
      `update stock_photos set status = 'approved', reviewed_by = 'Brendan Operator', reviewed_at = now(), review_attestation = 'attested' where id = ${q(PHOTO_ID)};`,
    );
    // A withdrawal cannot rewrite the approval every tenant row copied.
    expect(
      await rejects(() => 
        s.sqlAs(
          "service_role",
          `update stock_photos set status = 'withdrawn', withdrawn_by = 'B', withdrawn_at = now(), reviewed_by = 'Someone' where id = ${q(PHOTO_ID)};`,
        ),
      ),
    ).toContain("keeps the approval record");
    // approved back to pending refuses.
    expect(
      await rejects(() => 
        s.sqlAs("service_role", `update stock_photos set status = 'pending', reviewed_by = null, reviewed_at = null, review_attestation = null where id = ${q(PHOTO_ID)};`),
      ),
    ).toContain("not a permitted move");
    expect(await rejects(() => s.sqlAs("service_role", `delete from stock_photos where id = ${q(PHOTO_ID)};`))).toMatch(/permission denied/);
    expect(await rejects(() => s.sqlAs("postgres", `delete from stock_photos where id = ${q(PHOTO_ID)};`))).toContain("delete is not permitted");
    expect(await rejects(() => s.sqlAs("service_role", "truncate stock_photos;"))).toMatch(/permission denied/);
  });

  it("the store's rows land through 0011: fetch, approve, reject, place, withdraw (the whole ADR-0020 flow)", async () => {
    const s = stack();
    await tenantId(s, "alpha-drains");
    await tenantId(s, "bravo-heating");
    const tables = sqlStockTables(s);
    const env = { NODE_ENV: "production" };

    const fetched = await fetchStockCandidates(
      { pack: "trades_emergency", subjectId: "night-sky-clouds" },
      { tables, bytes: memoryBytesStore(), provider: pexelsDouble(), env },
    );
    expect(fetched).toMatchObject({ returned: 3, stored: 3, failed: 0 });
    const [a, b, c] = await tables.stockPhotos.listAll();
    expect([a, b, c].map((r) => r?.status)).toEqual(["pending", "pending", "pending"]);

    // Placement refuses a pending photo before the database ever sees it.
    await expect(placeStockPhoto("alpha-drains", a!.id, { tables, env })).rejects.toThrow(/only an approved photo/);

    const approved = await approveStockPhotos([a!.id, b!.id], { operator: "Brendan Operator", attest: true }, { tables });
    expect(approved.every((r) => r.outcome === "done")).toBe(true);
    expect((await rejectStockPhotos([c!.id], { operator: "Brendan Operator" }, { tables }))[0]?.outcome).toBe("done");

    const placed = await placeStockPhoto("alpha-drains", a!.id, { tables, env });
    expect(placed.inserted).toBe(true);
    expect((await placeStockPhoto("alpha-drains", a!.id, { tables, env })).inserted).toBe(false);
    await placeStockPhoto("bravo-heating", a!.id, { tables, env });
    await placeStockPhoto("bravo-heating", b!.id, { tables, env });

    const [row] = await s.sql<Record<string, unknown>>(`select * from media where id = ${q(placed.media.id)}`);
    expect(row).toMatchObject({
      license: "pexels",
      slot: "stock:atmosphere",
      stock_photo_id: a!.id,
      terms_url: "https://www.pexels.com/terms-of-service/",
      terms_version: "Last updated: November 15th, 2024",
      terms_read_on: "2026-09-25",
      review_status: "approved",
      reviewed_by: "Brendan Operator",
      consent_grant_id: null,
      attribution: `Photo by ${a!.photographerName} on Pexels`,
    });

    const withdrawn = await withdrawStockPhotos([a!.id], { operator: "Brendan Operator" }, {
      tables,
      tenantsUsing: (id) => tenantsUsingStockPhotoForOps(tables, id),
    });
    expect(withdrawn).toEqual([{ id: a!.id, outcome: "done", tenants: ["alpha-drains", "bravo-heating"] }]);
    const statuses = await s.sql<{ slug: string; stock_photo_id: string; review_status: string }>(
      "select t.slug, m.stock_photo_id, m.review_status from media m join tenants t on t.id = m.tenant_id order by 1, 2",
    );
    expect(statuses.filter((r) => r.stock_photo_id === a!.id).map((r) => r.review_status)).toEqual(["withdrawn", "withdrawn"]);
    expect(statuses.filter((r) => r.stock_photo_id === b!.id).map((r) => r.review_status)).toEqual(["approved"]);
    // The library row is still referenced: with the trigger set aside inside a
    // transaction that never commits, the foreign key (restrict) still refuses.
    expect(
      await rejects(() => 
        s.sqlAs("postgres", `begin; alter table stock_photos disable trigger stock_photos_guard; delete from stock_photos where id = ${q(a!.id)}; commit;`),
      ),
    ).toContain("media_stock_photo_id_fkey");
    const [trigger] = await s.sql<{ tgenabled: string }>("select tgenabled from pg_trigger where tgname = 'stock_photos_guard'");
    expect(trigger?.tgenabled).toBe("O");
  });

  it("reversal drops everything 0011 added; the guard refuses a pre-existing pexels row; re-apply succeeds", async () => {
    const s = stack();
    await s.sqlAs("postgres", reverseSql());
    expect(await s.sql("select to_regclass('public.stock_photos') as reg")).toEqual([{ reg: null }]);
    const mediaCols = (await s.sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name = 'media' order by ordinal_position",
    )).map((r) => r.column_name);
    expect(mediaCols).toEqual(["id", "tenant_id", "storage_path", "alt_text", "license", "attribution", "created_at", "slot", "photo_request_id", "exif_stripped"]);
    const leftovers = await s.sql(
      `select conname as name from pg_constraint where conname like 'media_%' and conname in ('media_pexels_provenance','media_owner_upload_has_grant','media_stock_slot','media_stock_pexels_only','media_review_status_known')
       union all select indexname from pg_indexes where indexname in ('media_pexels_provider_photo_idx','media_pexels_one_per_tenant','media_stock_photo_idx')
       union all select proname from pg_proc where proname = 'stock_photos_guard'`,
    );
    expect(leftovers).toEqual([]);

    // The guard: a row 0001 allowed but 0011 would demand provenance for.
    const tenant = await tenantId(s, "acme-plumbing");
    await s.sqlAs("postgres", `insert into media (tenant_id, storage_path, alt_text, license) values (${q(tenant)}, 'x/y.jpg', 'Sky.', 'pexels');`);
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toContain("migration 0011 refused: 1 media row(s)");
    expect(await s.sql("select to_regclass('public.stock_photos') as reg")).toEqual([{ reg: null }]);
    await s.sqlAs("postgres", "delete from media;");
    await s.sqlAs("postgres", MIGRATION);
    expect(await s.sql("select to_regclass('public.stock_photos')::text as reg")).toEqual([{ reg: "stock_photos" }]);
  });
});
