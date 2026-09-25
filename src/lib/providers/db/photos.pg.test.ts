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
import { photoTablesContract } from "./photos-contract";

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
});
