import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0017, compliance condition GG-H1 (docs/03, INV-28, "Status
// 2026-09-27, the sprint gg copy and wave A reviewed before push"): a Pexels
// media row's storage_path lies under its own library photo's directory, so a
// stock reject that deletes the rejected photo's bytes can never reach bytes a
// site serves from another photo. The shape block always runs; the scratch
// block proves the CHECK by insert attempt, its guard, its precondition query
// and its reversal, and skips loudly without a cluster. Every other scratch
// suite applies 0017 too (the stack applies every migration in order), so the
// stock store's real placements land through it there.

const config = requireScratchOrAnnounceSkip("media/stock-path-bound.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0017_media_stock_path_bound.sql"), "utf8");

/** The SQL a migration runs, comments dropped. */
const executable = (sql: string): string =>
  sql
    .split("\n")
    .filter((line) => !line.trimStart().startsWith("--"))
    .join("\n");

/** The indented SQL lines of a comment block that starts at `marker`, up to the next blank comment line. */
function commentSql(marker: string, stopAtBlank: boolean): string {
  const block = MIGRATION.slice(MIGRATION.indexOf(marker));
  const lines = block.split("\n").slice(1);
  const out: string[] = [];
  let started = false;
  for (const line of lines) {
    if (line.startsWith("--   ")) {
      started = true;
      out.push(line.slice(5));
    } else if (started && stopAtBlank) break;
  }
  return out.join("\n");
}

const PRECONDITION = commentSql("-- PRECONDITION", true);
const REVERSE = commentSql("-- ------------------------------------------------------------------ reverse", false);

describe("migration 0017, its shape (always runs)", () => {
  it("adds exactly one CHECK, compliance's expression, tightened only against a null library id", () => {
    const sql = executable(MIGRATION).replace(/\s+/g, " ");
    expect(sql).toContain(
      "alter table media add constraint media_stock_path_bound check ( license <> 'pexels' or coalesce(storage_path like 'stock-photos/' || stock_photo_id::text || '/%', false) );",
    );
    // Additive only: nothing dropped, altered in place, or granted.
    expect(sql).not.toMatch(/\bdrop\b|\balter column\b|\bgrant\b|\brevoke\b|\bupdate\b|\bdelete\b/i);
    expect(sql.match(/add constraint/gi)).toHaveLength(1);
  });

  it("states the precondition query, and its guard runs the same predicate", () => {
    expect(PRECONDITION.replace(/\s+/g, " ").trim()).toBe(
      "select count(*) from media where license = 'pexels' and (storage_path like 'stock-photos/' || stock_photo_id::text || '/%') is not true;",
    );
    expect(executable(MIGRATION).replace(/\s+/g, " ")).toContain(
      "where license = 'pexels' and (storage_path like 'stock-photos/' || stock_photo_id::text || '/%') is not true;",
    );
  });

  it("states its reversal", () => {
    expect(REVERSE.trim()).toBe("alter table media drop constraint if exists media_stock_path_bound;");
  });
});

// --------------------------------------------------------------- fixtures

const q = (v: string | number | null | undefined): string =>
  v === null || v === undefined ? "null" : typeof v === "number" ? String(v) : `'${v.replace(/'/g, "''")}'`;

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

const PHOTO_A = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const PHOTO_B = "6c1b8d2f-3e4a-4b6c-9d7e-8f9a0b1c2d3e";
const SHA = "c".repeat(64);

async function approvedPhoto(s: ScratchStack, id: string, providerPhotoId: string): Promise<void> {
  const cols: Record<string, string | number> = {
    id,
    provider: "pexels",
    provider_photo_id: providerPhotoId,
    pack: "trades_emergency",
    subject_id: "storm-clouds",
    alt_text: "Dark storm clouds across the sky.",
    content_type: "image/jpeg",
    width: 3000,
    height: 2000,
    provider_page_url: `https://www.pexels.com/photo/${providerPhotoId}/`,
    photographer_name: "A Photographer",
    photographer_url: "https://www.pexels.com/@a",
    license_name: "Pexels License",
    terms_url: "https://www.pexels.com/terms-of-service/",
    terms_version: "Last updated: November 15th, 2024",
    terms_read_on: "2026-09-25",
    retrieved_at: "2026-09-25T12:00:00Z",
    source_url: `https://images.pexels.com/photos/${providerPhotoId}/pexels-photo-${providerPhotoId}.jpeg`,
    source_sha256: SHA,
    storage_path: `stock-photos/${id}/source.jpg`,
  };
  const names = Object.keys(cols);
  await s.sqlAs("service_role", `insert into stock_photos (${names.join(", ")}) values (${names.map((n) => q(cols[n])).join(", ")});`);
  await s.sqlAs(
    "service_role",
    `update stock_photos set status = 'approved', reviewed_by = 'Brendan Operator', reviewed_at = now(), review_attestation = 'attested' where id = ${q(id)};`,
  );
}

/** A complete, live-shaped Pexels media row for library photo A, as `insertFromLibrary` writes it. */
function mediaInsertSql(tenant: string, overrides: Record<string, string | null> = {}): string {
  const cols: Record<string, string | null> = {
    tenant_id: tenant,
    storage_path: `stock-photos/${PHOTO_A}/source.jpg`,
    alt_text: "Dark storm clouds across the sky.",
    license: "pexels",
    slot: "stock:atmosphere",
    stock_photo_id: PHOTO_A,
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
    ...overrides,
  };
  const names = Object.keys(cols);
  return `insert into media (${names.join(", ")}) values (${names.map((n) => q(cols[n])).join(", ")});`;
}

async function tenantId(s: ScratchStack, slug: string): Promise<string> {
  const orgId = await s.db.organizations.getIdByName("The North");
  const { tenant } = await s.db.tenants.insert({ orgId: orgId as string, slug });
  return tenant.id;
}

// ------------------------------------------------------------------ tests

describe.skipIf(!config)("migration 0017 on scratch Postgres", () => {
  const stack = useScratchStack(config);

  it("applied: media_stock_path_bound is on media with the migration's definition", async () => {
    const [row] = await stack().sql<{ def: string }>(
      "select pg_get_constraintdef(oid) as def from pg_constraint where conrelid = 'media'::regclass and conname = 'media_stock_path_bound'",
    );
    expect(row?.def).toMatch(/license <> 'pexels'/);
    expect(row?.def).toMatch(/'stock-photos\/'::text \|\| \(?stock_photo_id\)?::text\)? \|\| '\/%'::text/);
  });

  it("a live-shaped row under its own photo's directory inserts, as do variant paths below it", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s, PHOTO_A, "2014422");
    await s.sqlAs("service_role", mediaInsertSql(tenant));
    await s.sqlAs("postgres", "delete from media;");
    await s.sqlAs("service_role", mediaInsertSql(tenant, { storage_path: `stock-photos/${PHOTO_A}/w1600.webp` }));
    const [{ n } = { n: -1 }] = await s.sql<{ n: number }>(`${PRECONDITION.replace(/;\s*$/, "")}`.replace("count(*)", "count(*)::int as n"));
    expect(n).toBe(0);
  });

  it("refuses a Pexels row pointing at another approved photo's bytes (the GG-H1 case)", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s, PHOTO_A, "2014422");
    await approvedPhoto(s, PHOTO_B, "3055511");
    // Every 0011 CHECK passes (a well-formed stock-photos/<uuid>/ path); only 0017 catches it.
    for (const storage_path of [`stock-photos/${PHOTO_B}/source.jpg`, `stock-photos/${PHOTO_B}/${PHOTO_A}/source.jpg`]) {
      const message = await rejects(() => s.sqlAs("service_role", mediaInsertSql(tenant, { storage_path })));
      expect(message, storage_path).toContain("media_stock_path_bound");
    }
    // And an update cannot move a placed row onto another photo's bytes.
    await s.sqlAs("service_role", mediaInsertSql(tenant));
    const moved = await rejects(() =>
      s.sqlAs("postgres", `update media set storage_path = 'stock-photos/${PHOTO_B}/source.jpg' where stock_photo_id = ${q(PHOTO_A)};`),
    );
    expect(moved).toContain("media_stock_path_bound");
  });

  it("reaches only Pexels rows: a generated row keeps any path", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await s.sqlAs(
      "service_role",
      `insert into media (tenant_id, storage_path, alt_text, license) values (${q(tenant)}, 'stock-photos/${PHOTO_B}/y.png', 'A pattern.', 'generated');`,
    );
  });

  it("reversal drops the bound; the guard then refuses a row that breaks it; re-apply succeeds once it is gone", async () => {
    const s = stack();
    const tenant = await tenantId(s, "acme-plumbing");
    await approvedPhoto(s, PHOTO_A, "2014422");
    await approvedPhoto(s, PHOTO_B, "3055511");

    await s.sqlAs("postgres", REVERSE);
    expect(await s.sql("select 1 from pg_constraint where conname = 'media_stock_path_bound'")).toEqual([]);

    // Without the bound, the GG-H1 row is admitted: this is what 0017 closes.
    await s.sqlAs("service_role", mediaInsertSql(tenant, { storage_path: `stock-photos/${PHOTO_B}/source.jpg` }));
    const [{ n } = { n: -1 }] = await s.sql<{ n: number }>(`${PRECONDITION.replace(/;\s*$/, "")}`.replace("count(*)", "count(*)::int as n"));
    expect(n).toBe(1);

    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toContain("migration 0017 refused: 1 pexels media row(s)");
    expect(await s.sql("select 1 from pg_constraint where conname = 'media_stock_path_bound'")).toEqual([]);

    await s.sqlAs("postgres", "delete from media;");
    await s.sqlAs("postgres", MIGRATION);
    expect(await s.sql("select 1 from pg_constraint where conname = 'media_stock_path_bound'")).toHaveLength(1);
  });
});
