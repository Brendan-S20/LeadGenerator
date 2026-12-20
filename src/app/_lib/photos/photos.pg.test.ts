import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { fakeOwnerBytesStore } from "@/lib/providers/storage";
import { PHOTO_CONSENT_WORDING_VERSION } from "./copy";
import { handlePhotoLinkRequest } from "./handler";
import { mintPhotoLink, type TenantFacts } from "./link";
import { photoTablesFrom } from "./tables";
import { fixedRandom, formPost, gpsJpeg, linkRequest, rawPost, stepPost, syntheticImage } from "./testing";
import type { UploadDeps } from "./upload";

// Scratch Postgres: migration 0012 (ADR-0019 decisions 1, 3, 4, 5; INV-1
// amendment and INV-14 ruling 2026-09-25) proven by insert attempt, by role,
// by trigger and by its reversal; then the owner photo link end to end
// through the handler over the real `postgresDb` adapter (supabase-js over
// PostgREST as the service role). The stack applies every migration in
// order, 0012 included. Skips loudly without a cluster. Images are synthetic.

const config = requireScratchOrAnnounceSkip("photos/photos.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0012_owner_photo_links.sql"), "utf8");

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

const ACCOUNT = "acct_pg0000000000000000000001";
const OTHER_ACCOUNT = "acct_pg0000000000000000000002";
const DIGEST = (n: number) => n.toString(16).padStart(64, "0");

describe.skipIf(!config)("migration 0012 on scratch Postgres", () => {
  const stack = useScratchStack(config);
  const as = (s: ScratchStack, q: string) => s.sqlAs("postgres", q);

  async function tenant(s: ScratchStack, slug: string): Promise<string> {
    await as(s, `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
    const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
    return row?.id as string;
  }

  async function accounts(s: ScratchStack): Promise<void> {
    await as(s, `insert into accounts (id, email) values ('${ACCOUNT}', 'one@example.test'), ('${OTHER_ACCOUNT}', 'two@example.test');`);
  }

  async function link(s: ScratchStack, tenantId: string, n: number, extra = ""): Promise<string> {
    const id = `00000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
    await as(s, `insert into photo_requests (id, tenant_id, pack, token_sha256, account_id${extra ? ", " + extra.split("=")[0] : ""})
                 values ('${id}', '${tenantId}', 'trades_replacement', '${DIGEST(n)}', '${ACCOUNT}'${extra ? ", " + extra.split("=")[1] : ""});`);
    return id;
  }

  async function grant(s: ScratchStack, tenantId: string, requestId: string, cls = "site_photos", method = "photo_link"): Promise<string> {
    await as(
      s,
      `insert into consent_grants (tenant_id, class, granted_by, method, evidence)
       values ('${tenantId}', '${cls}', 'photo_link:${requestId} account:${ACCOUNT}', '${method}', '{"wordingVersion":1}');`,
    );
    const [row] = await s.sql<{ id: string }>(`select id from consent_grants order by granted_at desc, id limit 1`);
    return row?.id as string;
  }

  function mediaInsert(tenantId: string, requestId: string, grantId: string, n: number, slot = "crew", overrides: Record<string, string> = {}): string {
    const id = `10000000-0000-4000-8000-${n.toString().padStart(12, "0")}`;
    const cols: Record<string, string> = {
      id: `'${id}'`,
      tenant_id: `'${tenantId}'`,
      storage_path: `'owner-photos/${tenantId}/${id}/master.jpg'`,
      alt_text: `'Alpha crew on a job'`,
      license: `'owner_upload'`,
      slot: `'${slot}'`,
      photo_request_id: `'${requestId}'`,
      exif_stripped: "true",
      review_status: `'pending'`,
      consent_grant_id: `'${grantId}'`,
      width: "1600",
      height: "1200",
      bytes: "123456",
      content_sha256: `'${DIGEST(1000 + n)}'`,
      ...overrides,
    };
    return `insert into media (${Object.keys(cols).join(", ")}) values (${Object.values(cols).join(", ")});`;
  }

  it("drops the token lookup and locks both tables to the service role, photo_requests to five updatable columns and no delete", async () => {
    const s = stack();
    const [row] = await s.sql<Record<string, boolean>>(`select
      to_regprocedure('public.photo_request_by_token(text)') is null as dropped,
      has_table_privilege('anon', 'photo_requests', 'select') as anon_req,
      has_table_privilege('authenticated', 'photo_requests', 'select') as auth_req,
      has_table_privilege('anon', 'media', 'select') as anon_media,
      has_table_privilege('authenticated', 'media', 'insert') as auth_media,
      has_table_privilege('service_role', 'photo_requests', 'delete') as sr_delete,
      has_table_privilege('service_role', 'media', 'insert') as sr_media,
      has_column_privilege('service_role', 'photo_requests', 'token_sha256', 'update') as sr_digest_update,
      has_column_privilege('service_role', 'photo_requests', 'completed_at', 'update') as sr_done_update,
      'site_photos' = any(enum_range(null::action_class)::text[]) as class_added`);
    expect(row).toEqual({
      dropped: true,
      anon_req: false,
      auth_req: false,
      anon_media: false,
      auth_media: false,
      sr_delete: false,
      sr_media: true,
      sr_digest_update: false,
      sr_done_update: true,
      class_added: true,
    });
  });

  it("photo_requests: the plaintext is retired, the digest is the shape, 14 days and 24 photos at most, one open link per tenant", async () => {
    const s = stack();
    await accounts(s);
    const t = await tenant(s, "alpha-roofing");
    expect(await rejects(() => link(s, t, 1, "token='plain-token'"))).toContain("photo_requests_token_retired");
    expect(await rejects(() => as(s, `insert into photo_requests (tenant_id, pack, token_sha256, account_id) values ('${t}', 'x', 'NOTHEX', '${ACCOUNT}');`))).toContain(
      "photo_requests_token_sha256_shape",
    );
    expect(await rejects(() => link(s, t, 2, "expires_at=now() + interval '15 days'"))).toContain("photo_requests_ttl_cap");
    expect(await rejects(() => link(s, t, 3, "max_photos=25"))).toContain("photo_requests_max_photos_range");
    expect(await rejects(() => as(s, `insert into photo_requests (tenant_id, pack, token_sha256, account_id) values ('${t}', 'x', '${DIGEST(4)}', 'acct_nobody');`))).toContain(
      "account_id",
    );
    await link(s, t, 5);
    expect(await rejects(() => link(s, t, 6))).toContain("photo_requests_one_open_per_tenant");
    const [defaults] = await s.sql<{ days: number; cap: number }>(
      `select extract(day from expires_at - created_at)::int as days, max_photos as cap from photo_requests`,
    );
    expect(defaults).toEqual({ days: 14, cap: 24 });
  });

  it("photo_requests' guard: the credential never changes, death marks are set once, and the grant pointer takes only this link's live site_photos grant", async () => {
    const s = stack();
    await accounts(s);
    const t = await tenant(s, "alpha-roofing");
    const other = await tenant(s, "beta-plumbing");
    const r = await link(s, t, 1);
    const r2 = await link(s, other, 2);

    expect(await rejects(() => as(s, `update photo_requests set token_sha256 = '${DIGEST(9)}' where id = '${r}';`))).toContain("never change");
    expect(await rejects(() => s.sqlAs("service_role", `update photo_requests set token_sha256 = '${DIGEST(9)}' where id = '${r}';`))).toContain(
      "permission denied",
    );
    expect(await rejects(() => s.sqlAs("service_role", `delete from photo_requests where id = '${r}';`))).toContain("permission denied");

    const wrongTenant = await grant(s, other, r);
    const notThisLink = await grant(s, t, r2);
    const googleClass = await grant(s, t, r, "media", "portal_toggle");
    for (const g of [wrongTenant, notThisLink, googleClass]) {
      expect(await rejects(() => s.sqlAs("service_role", `update photo_requests set consent_grant_id = '${g}' where id = '${r}';`))).toContain(
        "live site_photos photo_link grant",
      );
    }
    const good = await grant(s, t, r);
    await s.sqlAs("service_role", `update photo_requests set consent_grant_id = '${good}' where id = '${r}';`);
    expect(await rejects(() => as(s, `update photo_requests set consent_grant_id = null where id = '${r}';`))).toContain("never unset");

    await s.sqlAs("service_role", `update photo_requests set completed_at = now() where id = '${r}';`);
    expect(await rejects(() => s.sqlAs("service_role", `update photo_requests set completed_at = now() + interval '1 hour' where id = '${r}';`))).toContain(
      "set once",
    );
  });

  it("consent_grants: a photo_link grant is always site_photos, and the ledger stays append only", async () => {
    const s = stack();
    await accounts(s);
    const t = await tenant(s, "alpha-roofing");
    const r = await link(s, t, 1);
    expect(await rejects(() => grant(s, t, r, "media", "photo_link"))).toContain("consent_grants_photo_link_is_site_photos");
    expect(await rejects(() => grant(s, t, r, "site_photos", "made_up"))).toContain("consent_grants_method_check");
    const g = await grant(s, t, r);
    expect(await rejects(() => as(s, `delete from consent_grants where id = '${g}';`))).toContain("append-only");
    expect(await rejects(() => as(s, `update consent_grants set evidence = 'x' where id = '${g}';`))).toContain("immutable");
  });

  it("media: an owner row needs its link's live current grant, is born pending, fits the caps, and never changes its provenance", async () => {
    const s = stack();
    await accounts(s);
    const t = await tenant(s, "alpha-roofing");
    const r = await link(s, t, 1);

    expect(await rejects(() => as(s, mediaInsert(t, r, "00000000-0000-4000-8000-00000000dead", 1)))).toContain("current consent grant");
    const g = await grant(s, t, r);
    await s.sqlAs("service_role", `update photo_requests set consent_grant_id = '${g}' where id = '${r}';`);

    expect(await rejects(() => as(s, mediaInsert(t, r, g, 2, "crew", { review_status: "'approved'" })))).toContain("born pending");
    expect(await rejects(() => as(s, mediaInsert(t, r, g, 3, "crew", { storage_path: "'https://example.com/a.jpg'" })))).toContain("media_owner_upload_record");
    expect(await rejects(() => as(s, mediaInsert(t, r, g, 4, "crew", { width: "500", height: "400" })))).toContain("media_owner_upload_record");
    expect(await rejects(() => as(s, mediaInsert(t, r, g, 5, "Crew Slot")))).toContain("media_owner_upload_record");

    for (let i = 10; i < 13; i += 1) await s.sqlAs("service_role", mediaInsert(t, r, g, i));
    expect(await rejects(() => s.sqlAs("service_role", mediaInsert(t, r, g, 13)))).toContain("at most 3 photos");
    expect(await rejects(() => s.sqlAs("service_role", mediaInsert(t, r, g, 14, "owner", { content_sha256: `'${DIGEST(1010)}'` })))).toContain(
      "media_owner_content_per_tenant",
    );

    const slots = ["job1_before", "job1_after", "job2_before", "job2_after", "job3_before", "job3_after", "owner"];
    let n = 20;
    for (const slot of slots) for (let i = 0; i < 3; i += 1) await s.sqlAs("service_role", mediaInsert(t, r, g, n++, slot));
    const [count] = await s.sql<{ n: number }>(`select count(*)::int as n from media where photo_request_id = '${r}'`);
    expect(count?.n).toBe(24);
    expect(await rejects(() => s.sqlAs("service_role", mediaInsert(t, r, g, 99, "extra_slot")))).toContain("accepted its 24 photos");

    const first = "10000000-0000-4000-8000-000000000010";
    expect(await rejects(() => s.sqlAs("service_role", `update media set consent_grant_id = null where id = '${first}';`))).toMatch(/provenance|media_owner/);
    expect(await rejects(() => s.sqlAs("service_role", `update media set storage_path = 'x' where id = '${first}';`))).toContain("provenance");
    await s.sqlAs("service_role", `update media set review_status = 'withdrawn', reviewed_by = 'Op Erator', reviewed_at = now() where id = '${first}';`);
    expect(await rejects(() => s.sqlAs("service_role", `update media set review_status = 'pending' where id = '${first}';`))).toContain("stays withdrawn");
  }, 60_000);

  it("media: the 60 live per tenant cap, and a dead link takes nothing", async () => {
    const s = stack();
    await accounts(s);
    const t = await tenant(s, "alpha-roofing");
    // 60 live rows under three older links, each done after filling it.
    let n = 0;
    for (let l = 1; l <= 3; l += 1) {
      const r = await link(s, t, l);
      const g = await grant(s, t, r);
      await s.sqlAs("service_role", `update photo_requests set consent_grant_id = '${g}' where id = '${r}';`);
      const slots = ["job1_before", "job1_after", "job2_before", "job2_after", "job3_before", "job3_after", "crew"];
      let added = 0;
      for (const slot of slots) for (let i = 0; i < 3 && added < 20; i += 1, added += 1) await s.sqlAs("service_role", mediaInsert(t, r, g, n++, slot));
      await s.sqlAs("service_role", `update photo_requests set completed_at = now() where id = '${r}';`);
      expect(await rejects(() => s.sqlAs("service_role", mediaInsert(t, r, g, 900 + l, "owner")))).toContain("not live");
    }
    const r = await link(s, t, 4);
    const g = await grant(s, t, r);
    await s.sqlAs("service_role", `update photo_requests set consent_grant_id = '${g}' where id = '${r}';`);
    expect(await rejects(() => s.sqlAs("service_role", mediaInsert(t, r, g, 999, "owner")))).toContain("at most 60");
    // 60+ sequential inserts against scratch Postgres: green alone in about 2 s,
    // past the 5 s default under full-suite load. Explicit, never skipped.
  }, 60_000);

  it("the reverse block runs clean on an empty schema and 0012 applies again after it", async () => {
    const s = stack();
    await as(s, reverseSql());
    const [after] = await s.sql<Record<string, unknown>>(`select
      to_regprocedure('public.photo_request_by_token(text)') is not null as fn_back,
      (select count(*)::int from information_schema.columns where table_name = 'photo_requests') as request_cols,
      'site_photos' = any(enum_range(null::action_class)::text[]) as class_still_there,
      has_table_privilege('service_role', 'photo_requests', 'delete') as sr_delete`);
    expect(after).toEqual({ fn_back: true, request_cols: 8, class_still_there: false, sr_delete: true });
    await as(s, MIGRATION);
    const [again] = await s.sql<{ dropped: boolean }>(`select to_regprocedure('public.photo_request_by_token(text)') is null as dropped`);
    expect(again?.dropped).toBe(true);
  });
});

describe.skipIf(!config)("the owner photo link end to end over the real adapter", () => {
  const stack = useScratchStack(config);

  async function world(s: ScratchStack) {
    const db = s.db;
    await db.accounts.insert({ id: "acct_pgflow00000000000000001", email: "owner@example.test" });
    await db.tenants.insert({ orgId: (await db.organizations.getIdByName("The North")) as string, slug: "alpha-roofing", businessName: "Alpha Roofing", vertical: "trades_replacement" });
    await db.tenants.insert({ orgId: (await db.organizations.getIdByName("The North")) as string, slug: "beta-plumbing", businessName: "Beta Plumbing", vertical: "trades_emergency" });
    const tenant: TenantFacts = {
      async exists(slug) {
        return (await db.tenants.getBySlug(slug)) !== null;
      },
      async subscription(slug) {
        return { state: "active", accountId: slug === "alpha-roofing" ? "acct_pgflow00000000000000001" : null };
      },
      async pack(slug) {
        return (await db.tenants.getBySlug(slug))?.vertical ?? null;
      },
      async businessName(slug) {
        return (await db.tenants.getBySlug(slug))?.businessName ?? null;
      },
    };
    const tables = photoTablesFrom(db);
    const bytes = fakeOwnerBytesStore();
    const deps = (): UploadDeps => ({ tables, tenant, bytes: () => bytes });
    return { db, tenant, tables, bytes, deps };
  }

  it("mint (digest only), consent before bytes, GPS photos by both paths stored clean, the row in Postgres, done, and the second use refused", async () => {
    const s = stack();
    const w = await world(s);
    expect(await mintPhotoLink("beta-plumbing", { tables: w.tables, tenant: w.tenant })).toEqual({ kind: "unclaimed" });

    const minted = await mintPhotoLink("alpha-roofing", { tables: w.tables, tenant: w.tenant, random: fixedRandom(6) });
    if (minted.kind !== "minted") throw new Error(minted.kind);
    const stored = await s.sql<{ token: string | null; token_sha256: string }>(`select token, token_sha256 from photo_requests`);
    expect(stored).toHaveLength(1);
    expect(stored[0]?.token).toBeNull();
    expect(JSON.stringify(stored)).not.toContain(minted.token);

    const send = (req: Request) => handlePhotoLinkRequest(req, minted.token, w.deps);
    expect((await send(formPost(minted.token, "crew", await syntheticImage("jpeg")))).status).toBe(409);
    expect(w.bytes.puts).toBe(0);
    expect(await s.sql(`select id from media`)).toEqual([]);

    expect((await send(stepPost(minted.token, "agree"))).status).toBe(200);
    const grants = await s.sql<{ class: string; method: string; granted_by: string; evidence: string }>(
      `select class::text as class, method, granted_by, evidence from consent_grants`,
    );
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({ class: "site_photos", method: "photo_link", granted_by: `photo_link:${minted.requestId} account:acct_pgflow00000000000000001` });
    expect(JSON.parse(grants[0]?.evidence as string)).toMatchObject({ wordingVersion: PHOTO_CONSENT_WORDING_VERSION });
    expect(PHOTO_CONSENT_WORDING_VERSION).toBe(2);

    expect((await send(formPost(minted.token, "crew", await gpsJpeg()))).status).toBe(200);
    expect((await send(rawPost(minted.token, "owner", await gpsJpeg(1500, 1100, 20), "pg-retry-0001"))).status).toBe(200);
    const media = await s.sql<Record<string, unknown>>(
      `select license, review_status, exif_stripped, slot, storage_path, tenant_id, consent_grant_id, client_upload_id from media order by created_at, id`,
    );
    expect(media).toHaveLength(2);
    const [grantRow] = await s.sql<{ id: string }>(`select id from consent_grants`);
    const [tenantRow] = await s.sql<{ id: string }>(`select id from tenants where slug = 'alpha-roofing'`);
    for (const row of media) {
      expect(row).toMatchObject({ license: "owner_upload", review_status: "pending", exif_stripped: true, consent_grant_id: grantRow?.id, tenant_id: tenantRow?.id });
      const bytes = w.bytes.get(row.storage_path as string) as Uint8Array;
      expect(Buffer.from(bytes).includes("NL-TEST-DATUM")).toBe(false);
    }
    expect(media.map((m) => m.client_upload_id)).toEqual([null, "pg-retry-0001"]);

    expect((await send(stepPost(minted.token, "done", "&confirm=1"))).status).toBe(200);
    expect((await send(linkRequest(minted.token))).status).toBe(404);
    expect((await send(formPost(minted.token, "job1_before", await syntheticImage("jpeg", 1300, 900)))).status).toBe(404);
    expect(await s.sql(`select id from media`)).toHaveLength(2);
  });
});
