/**
 * The real `postgresDb().photoRequests`, `.sitePhotoGrants` and
 * `.ownerMedia` against migration 0012 on scratch Postgres, through
 * PostgREST 12, the way the live project will serve them. ADR-0019
 * decisions 1, 3, 4 and 5. The same contract runs over the fake in
 * `photos-fake.test.ts`; this run is the one that proves 0012's CHECKs,
 * triggers, grants and indexes answer the adapter as the fake says they do.
 * Skips loudly without a cluster (see src/app/_lib/testing/scratch-postgres.ts).
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { actionLogOpsContract, photoTablesContract } from "./photos-contract";
import { ACTION_LOG_CLASSES } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/photos.pg.test.ts");

describe.skipIf(!config)("owner photo tables on scratch Postgres with 0012", () => {
  const stack = useScratchStack(config);

  photoTablesContract({
    db: () => stack().db,
    async seed(db, slugs, accountIds) {
      const orgId = (await db.organizations.getIdByName("The North")) as string;
      const ids: Record<string, string> = {};
      for (const slug of slugs) ids[slug] = (await db.tenants.insert({ orgId, slug })).tenant.id;
      for (const [i, id] of accountIds.entries()) await db.accounts.insert({ id, email: `owner${i}@example.com` });
      return ids;
    },
  });

  // W2 (INV-28 wave 3): the unnotified ops read over every action_log class.
  // No writer of a Google class exists yet, so the rows go in as the table
  // owner, each on a grant of its own class and tenant, as 0001 requires.
  actionLogOpsContract({
    async withActionLog(rows) {
      const s = stack();
      const orgId = (await s.db.organizations.getIdByName("The North")) as string;
      const tenantIds: Record<string, string> = {};
      for (const slug of ["alpha-drains", "bravo-heating"]) tenantIds[slug] = (await s.db.tenants.insert({ orgId, slug })).tenant.id;
      const grants = new Map<string, string>();
      const statements: string[] = [];
      for (const row of rows) {
        const key = `${row.slug}:${row.class}`;
        if (!grants.has(key)) {
          const id = `00000000-0000-4000-8000-${String(grants.size + 1).padStart(12, "0")}`;
          grants.set(key, id);
          const method = row.class === "site_photos" ? "photo_link" : "portal_toggle";
          const grantedBy = row.class === "site_photos" ? "photo_link:x account:y" : "owner";
          statements.push(
            `insert into consent_grants (id, tenant_id, class, granted_by, method, evidence) values ('${id}', '${tenantIds[row.slug]}', '${row.class}', '${grantedBy}', '${method}', 'w');`,
          );
        }
        const lit = (v: string | null) => (v === null ? "null" : `'${v.replace(/'/g, "''")}'`);
        statements.push(
          `insert into action_log (id, tenant_id, consent_grant_id, class, action, target, payload, performed_at, notified_at) values (` +
            `'${row.id}', '${tenantIds[row.slug]}', '${grants.get(key)}', '${row.class}', ${lit(row.action)}, ${lit(row.target)}, ` +
            `${lit(JSON.stringify(row.payload))}::jsonb, '${row.performedAt}', ${lit(row.notifiedAt)});`,
        );
      }
      await s.sqlAs("postgres", statements.join("\n"));
      return s.db;
    },
  });

  it("W2: ACTION_LOG_CLASSES is exactly the live enum_range(null::action_class), in order", async () => {
    const [row] = await stack().sql<{ classes: string[] }>(`select enum_range(null::action_class)::text[] as classes`);
    expect(row?.classes).toEqual([...ACTION_LOG_CLASSES]);
  });

  it("an owner row lands exactly as 0012 describes it: exif_stripped, pending, no stock provenance", async () => {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    const tenantId = (await s.db.tenants.insert({ orgId, slug: "alpha-drains" })).tenant.id;
    await s.db.accounts.insert({ id: "acct_alpha_0001", email: "owner@example.com" });
    const now = Date.now();
    const { request } = await s.db.photoRequests.mint("alpha-drains", {
      id: "11111111-1111-4111-8111-111111111111",
      pack: "trades_replacement",
      accountId: "acct_alpha_0001",
      tokenSha256: "a".repeat(64),
      createdAt: new Date(now - 1000).toISOString(),
      expiresAt: new Date(now + 86_400_000).toISOString(),
      maxPhotos: 24,
    });
    const grant = await s.db.sitePhotoGrants.insert("alpha-drains", {
      id: "22222222-2222-4222-8222-222222222222",
      grantedBy: `photo_link:${request.id} account:acct_alpha_0001`,
      grantedAt: new Date(now).toISOString(),
      evidence: "wording v1",
    });
    await s.db.photoRequests.attachGrant("alpha-drains", request.id, grant.id);
    const id = "33333333-3333-4333-8333-333333333333";
    await s.db.ownerMedia.insertPending("alpha-drains", {
      id,
      slot: "crew",
      storagePath: `owner-photos/${tenantId}/${id}/master.jpg`,
      altText: "Alpha Drains crew on a job",
      consentGrantId: grant.id,
      photoRequestId: request.id,
      width: 1920,
      height: 1280,
      bytes: 400_000,
      contentSha256: "b".repeat(64),
      clientUploadId: null,
    });
    const [row] = await s.sql<Record<string, unknown>>(
      `select license, exif_stripped, review_status, stock_photo_id, provider_photo_id, attribution from media where id = '${id}'`,
    );
    expect(row).toEqual({ license: "owner_upload", exif_stripped: true, review_status: "pending", stock_photo_id: null, provider_photo_id: null, attribution: null });
    const [link] = await s.sql<Record<string, unknown>>(`select token, token_sha256 from photo_requests where id = '${request.id}'`);
    expect(link).toEqual({ token: null, token_sha256: "a".repeat(64) });
    const [cg] = await s.sql<Record<string, unknown>>(`select class::text as class, method from consent_grants where id = '${grant.id}'`);
    expect(cg).toEqual({ class: "site_photos", method: "photo_link" });
  });

  it("getById returns only a site_photos photo_link grant: a Google-class grant of the same tenant never comes back", async () => {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    const tenantId = (await s.db.tenants.insert({ orgId, slug: "alpha-drains" })).tenant.id;
    const id = "44444444-4444-4444-8444-444444444444";
    await s.sqlAs(
      "postgres",
      `insert into consent_grants (id, tenant_id, class, granted_by, method, evidence) values ('${id}', '${tenantId}', 'media', 'owner', 'portal_toggle', 'w');`,
    );
    expect(await s.sql(`select id from consent_grants where id = '${id}'`)).toHaveLength(1);
    expect(await s.db.sitePhotoGrants.getById("alpha-drains", id)).toBeNull();
  });

  it("a site_photos action is refused on a Google-class grant of the same tenant, lands as class site_photos, and 0001 keeps it append only", async () => {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    const tenantId = (await s.db.tenants.insert({ orgId, slug: "alpha-drains" })).tenant.id;
    const google = "55555555-5555-4555-8555-555555555555";
    await s.sqlAs(
      "postgres",
      `insert into consent_grants (id, tenant_id, class, granted_by, method, evidence) values ('${google}', '${tenantId}', 'reviews', 'owner', 'portal_toggle', 'w');`,
    );
    const input = {
      id: "66666666-6666-4666-8666-666666666666",
      consentGrantId: google,
      action: "site_photos.promote",
      target: null,
      payload: { added: ["m"] },
      performedAt: new Date().toISOString(),
    };
    await expect(s.db.sitePhotoActions.insert("alpha-drains", input)).rejects.toMatchObject({ kind: "refused" });
    expect(await s.sql(`select id from action_log`)).toEqual([]);

    const grant = await s.db.sitePhotoGrants.insert("alpha-drains", {
      id: "77777777-7777-4777-8777-777777777777",
      grantedBy: "photo_link:x account:y",
      grantedAt: new Date().toISOString(),
      evidence: "wording v1",
    });
    const row = await s.db.sitePhotoActions.insert("alpha-drains", { ...input, consentGrantId: grant.id });
    const [stored] = await s.sql<Record<string, unknown>>(`select class::text as class, consent_grant_id, notified_at from action_log where id = '${row.id}'`);
    expect(stored).toEqual({ class: "site_photos", consent_grant_id: grant.id, notified_at: null });
    // 0001's trigger, for the service role too: no edit but notified_at, no delete.
    await expect(s.sqlAs("service_role", `update action_log set payload = '{}' where id = '${row.id}';`)).rejects.toThrow(/immutable/);
    await expect(s.sqlAs("service_role", `delete from action_log where id = '${row.id}';`)).rejects.toThrow(/append-only/);
    await s.db.sitePhotoActions.markNotified("alpha-drains", row.id, "2026-09-25T15:01:00.000Z");
    await expect(s.sqlAs("service_role", `update action_log set notified_at = now() where id = '${row.id}';`)).rejects.toThrow(/cannot be changed/);
  });
});
