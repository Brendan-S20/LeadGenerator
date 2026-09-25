/**
 * `postgresDb()`'s owner photo tables against a scripted PostgREST: the real
 * supabase-js client with `fetch` injected, so nothing leaves the process.
 * Pins what the scratch run cannot see: the filters every request carries,
 * the fixed class and method in a grant's body, and that an error or a log
 * line never carries a row value PostgREST echoed. `photos.pg.test.ts`
 * proves PostgREST and 0012 answer these requests the way the contract says.
 */

import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { postgresDb } from "./postgres";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const REQUEST_ID = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const GRANT_ID = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
const DIGEST = "d".repeat(64);
const PRIVATE = "owner@private-home.example 12 Owner Street";

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
  const logs: DbLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 1 });
  return { db: postgresDb({ client, logger: (r) => logs.push(r) }), requests, logs };
}

const tenantRow = { id: TENANT_ID };
const requestRow = {
  id: REQUEST_ID,
  tenant_id: TENANT_ID,
  pack: "trades_replacement",
  account_id: "acct_1",
  created_at: "2026-09-25T12:00:00.123456+00:00",
  expires_at: "2026-10-09T12:00:00+00:00",
  max_photos: 24,
  completed_at: null,
  revoked_at: null,
  superseded_at: null,
  consent_grant_id: null,
};

describe("owner photo tables: request shapes", () => {
  it("getByTokenSha256 filters on the digest, selects no credential column, and sends nothing for a malformed digest", async () => {
    const { db, requests } = harness(() => json({ ...requestRow, tenants: { slug: "alpha-drains" } }));
    expect(await db.photoRequests.getByTokenSha256("short")).toBeNull();
    expect(requests).toEqual([]);
    const row = await db.photoRequests.getByTokenSha256(DIGEST);
    expect(row).toMatchObject({ id: REQUEST_ID, slug: "alpha-drains", createdAt: "2026-09-25T12:00:00.123Z" });
    expect(requests[0]!.table).toBe("photo_requests");
    expect(requests[0]!.params.get("token_sha256")).toBe(`eq.${DIGEST}`);
    expect(requests[0]!.params.get("select")).not.toMatch(/\btoken\b|token_sha256/);
  });

  it("a grant's class and method come from the namespace, never the caller", async () => {
    const { db, requests } = harness((req) =>
      req.table === "tenants"
        ? json(tenantRow)
        : json([{ id: GRANT_ID, tenant_id: TENANT_ID, class: "site_photos", method: "photo_link", granted_by: "g", granted_at: "2026-09-25T12:00:00+00:00", evidence: "e", revoked_at: null }], 201),
    );
    const input = { id: GRANT_ID, grantedBy: "g", grantedAt: "2026-09-25T12:00:00.000Z", evidence: "e", class: "media", method: "portal_toggle" };
    await db.sitePhotoGrants.insert("alpha-drains", input as never);
    const post = requests.find((r) => r.method === "POST")!;
    expect(post.table).toBe("consent_grants");
    expect(post.body).toMatchObject({ class: "site_photos", method: "photo_link", tenant_id: TENANT_ID });
  });

  it("every owner media read filters on the tenant's slug and the owner_upload licence", async () => {
    const { db, requests } = harness(() => json([]));
    await db.ownerMedia.getById("alpha-drains", REQUEST_ID);
    await db.ownerMedia.findByContentSha256("alpha-drains", DIGEST);
    await db.ownerMedia.listByRequest("alpha-drains", REQUEST_ID);
    const reads = requests.filter((r) => r.table === "media");
    expect(reads).toHaveLength(3);
    for (const r of reads) {
      expect(r.params.get("tenants.slug")).toBe("eq.alpha-drains");
      expect(r.params.get("license")).toBe("eq.owner_upload");
    }
  });

  it("insertPending writes exif_stripped, pending and the owner licence whatever the caller passes", async () => {
    let posted: unknown;
    const { db } = harness((req) => {
      if (req.table === "tenants") return json(tenantRow);
      if (req.method === "POST") {
        posted = req.body;
        return json([], 201);
      }
      return json(null);
    });
    await db.ownerMedia
      .insertPending("alpha-drains", {
        id: GRANT_ID,
        slot: "crew",
        storagePath: `owner-photos/${TENANT_ID}/${GRANT_ID}/master.jpg`,
        altText: "a",
        consentGrantId: GRANT_ID,
        photoRequestId: REQUEST_ID,
        width: 2000,
        height: 1500,
        bytes: 1,
        contentSha256: DIGEST,
        clientUploadId: null,
        ...({ license: "pexels", reviewStatus: "approved" } as object),
      })
      .catch(() => undefined);
    expect(posted).toMatchObject({ license: "owner_upload", review_status: "pending", exif_stripped: true, attribution: null });
  });

  it("an error echoing row values carries none of them into the DbError or the log", async () => {
    const { db, logs } = harness((req) =>
      req.table === "tenants"
        ? json(tenantRow)
        : json({ code: "P0001", message: `media: refused ${PRIVATE}`, details: `Failing row contains (${PRIVATE})`, hint: PRIVATE }, 400),
    );
    const error = await db.ownerMedia
      .insertPending("alpha-drains", {
        id: GRANT_ID,
        slot: "crew",
        storagePath: `owner-photos/${TENANT_ID}/${GRANT_ID}/master.jpg`,
        altText: PRIVATE,
        consentGrantId: GRANT_ID,
        photoRequestId: REQUEST_ID,
        width: 2000,
        height: 1500,
        bytes: 1,
        contentSha256: DIGEST,
        clientUploadId: null,
      })
      .then(
        () => null,
        (e: unknown) => e,
      );
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).kind).toBe("refused");
    const text = `${(error as Error).message} ${JSON.stringify(logs)}`;
    expect(text).not.toContain("Owner Street");
    expect(text).not.toContain("private-home");
  });

  const MEDIA_ID = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const ACTION_ID = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  const mediaRow = {
    id: MEDIA_ID,
    tenant_id: TENANT_ID,
    slot: "crew",
    storage_path: `owner-photos/${TENANT_ID}/${MEDIA_ID}/master.jpg`,
    alt_text: "a",
    license: "owner_upload",
    review_status: "approved",
    reviewed_at: "2026-09-25T15:00:00+00:00",
    reviewed_by: "Brendan Operator",
    consent_grant_id: GRANT_ID,
    photo_request_id: REQUEST_ID,
    width: 2000,
    height: 1500,
    bytes: 1,
    content_sha256: DIGEST,
    client_upload_id: null,
    created_at: "2026-09-25T12:00:00+00:00",
  };
  const actionRow = {
    id: ACTION_ID,
    tenant_id: TENANT_ID,
    consent_grant_id: GRANT_ID,
    class: "site_photos",
    action: "site_photos.promote",
    target: null,
    payload: { added: 1 },
    performed_at: "2026-09-25T15:00:00+00:00",
    notified_at: null,
  };

  it("approve is one PATCH filtered on tenant, licence and pending, writing only the three review columns", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json(tenantRow) : json([mediaRow])));
    const row = await db.ownerMedia.approve("alpha-drains", MEDIA_ID, { reviewedBy: "Brendan Operator", at: "2026-09-25T15:00:00.000Z" });
    expect(row).toMatchObject({ id: MEDIA_ID, reviewStatus: "approved", reviewedAt: "2026-09-25T15:00:00.000Z" });
    const patch = requests.find((r) => r.method === "PATCH")!;
    expect(patch.table).toBe("media");
    expect(Object.fromEntries(["id", "tenant_id", "license", "review_status"].map((k) => [k, patch.params.get(k)]))).toEqual({
      id: `eq.${MEDIA_ID}`,
      tenant_id: `eq.${TENANT_ID}`,
      license: "eq.owner_upload",
      review_status: "eq.pending",
    });
    expect(patch.body).toEqual({ review_status: "approved", reviewed_at: "2026-09-25T15:00:00.000Z", reviewed_by: "Brendan Operator" });
    expect(requests.filter((r) => r.method !== "GET" && r.method !== "PATCH")).toEqual([]);
  });

  it("a reject the guard refuses (P0001) is conflict, and nothing it echoed reaches the error or the log", async () => {
    const { db, logs } = harness((req) =>
      req.table === "tenants" ? json(tenantRow) : json({ code: "P0001", message: `media: withdrawn ${PRIVATE}`, details: PRIVATE, hint: null }, 400),
    );
    const error = await db.ownerMedia.reject("alpha-drains", MEDIA_ID, { reviewedBy: "Brendan Operator", at: "2026-09-25T15:00:00.000Z" }).then(
      () => null,
      (e: unknown) => e,
    );
    expect((error as DbError).kind).toBe("conflict");
    expect(`${(error as Error).message} ${JSON.stringify(logs)}`).not.toContain("Owner Street");
  });

  it("listForOps selects no storage path, digest, grant or alt text, and crosses tenants by design", async () => {
    const { db, requests } = harness(() => json([]));
    expect(await db.ownerMedia.listForOps({ reviewStatus: "pending" })).toEqual([]);
    const [read] = requests;
    expect(read!.table).toBe("media");
    expect(read!.params.get("license")).toBe("eq.owner_upload");
    expect(read!.params.get("review_status")).toBe("eq.pending");
    expect(read!.params.has("tenants.slug")).toBe(false);
    const select = read!.params.get("select")!;
    for (const column of ["storage_path", "content_sha256", "consent_grant_id", "alt_text", "client_upload_id"]) expect(select).not.toContain(column);
  });

  it("an action insert checks the grant first, then POSTs once with the class fixed, never as an upsert", async () => {
    const { db, requests } = harness((req) => {
      if (req.table === "tenants") return json(tenantRow);
      if (req.table === "consent_grants") return json({ id: GRANT_ID, tenant_id: TENANT_ID, class: "site_photos" });
      return json([actionRow], 201);
    });
    await db.sitePhotoActions.insert("alpha-drains", {
      id: ACTION_ID,
      consentGrantId: GRANT_ID,
      action: "site_photos.promote",
      target: null,
      payload: { added: 1 },
      performedAt: "2026-09-25T15:00:00.000Z",
      ...({ class: "reviews" } as object),
    });
    const grantRead = requests.find((r) => r.table === "consent_grants")!;
    expect(grantRead.params.get("id")).toBe(`eq.${GRANT_ID}`);
    const posts = requests.filter((r) => r.method === "POST");
    expect(posts).toHaveLength(1);
    expect(posts[0]!.table).toBe("action_log");
    expect(posts[0]!.params.get("on_conflict")).toBeNull();
    expect(posts[0]!.body).toEqual({
      id: ACTION_ID,
      tenant_id: TENANT_ID,
      consent_grant_id: GRANT_ID,
      class: "site_photos",
      action: "site_photos.promote",
      target: null,
      payload: { added: 1 },
      performed_at: "2026-09-25T15:00:00.000Z",
    });
  });

  it("an action on another tenant's grant, or a Google-class grant, is refused before any insert", async () => {
    for (const grant of [
      { id: GRANT_ID, tenant_id: "99999999-9999-4999-8999-999999999999", class: "site_photos" },
      { id: GRANT_ID, tenant_id: TENANT_ID, class: "reviews" },
    ]) {
      const { db, requests } = harness((req) => (req.table === "tenants" ? json(tenantRow) : json(grant)));
      const error = await db.sitePhotoActions
        .insert("alpha-drains", { id: ACTION_ID, consentGrantId: GRANT_ID, action: "a", target: null, payload: null, performedAt: "2026-09-25T15:00:00.000Z" })
        .then(
          () => null,
          (e: unknown) => e,
        );
      expect((error as DbError).kind).toBe("refused");
      expect(requests.filter((r) => r.method === "POST")).toEqual([]);
    }
  });

  it("markNotified is one PATCH from null, writing notified_at alone", async () => {
    const { db, requests } = harness((req) => (req.table === "tenants" ? json(tenantRow) : json([{ ...actionRow, notified_at: "2026-09-25T15:01:00+00:00" }])));
    const row = await db.sitePhotoActions.markNotified("alpha-drains", ACTION_ID, "2026-09-25T15:01:00.000Z");
    expect(row.notifiedAt).toBe("2026-09-25T15:01:00.000Z");
    const patch = requests.find((r) => r.method === "PATCH")!;
    expect(patch.table).toBe("action_log");
    expect(patch.params.get("notified_at")).toBe("is.null");
    expect(patch.params.get("class")).toBe("eq.site_photos");
    expect(patch.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(patch.body).toEqual({ notified_at: "2026-09-25T15:01:00.000Z" });
  });
});
