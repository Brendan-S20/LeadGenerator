/**
 * `postgresDb().stockPhotos` and `.stockMedia` against a scripted PostgREST:
 * the real supabase-js client with `fetch` injected, so nothing leaves the
 * process. Proves the request shapes and how responses and errors are read.
 * `stock.pg.test.ts` proves PostgREST and 0011 answer that way.
 */

import { describe, expect, it } from "vitest";
import { createDbClient } from "./client";
import { DbError } from "./errors";
import type { DbLogRecord } from "./log";
import { postgresDb, STOCK_PHOTOS_TABLE } from "./postgres";
import type { StockMediaInsert, StockPhotoInsert } from "./types";

const BASE = "https://abcdefghijklmnopqrst.supabase.co";
const ENV = { SUPABASE_URL: BASE, SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only_0123456789" };
const T = "2026-09-25T12:00:00.123456+00:00";
const PHOTO_ID = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const TENANT_ID = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const MEDIA_ID = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
const SECRET_NAME = "Secret Photographer Name";

interface Req {
  method: string;
  table: string;
  params: URLSearchParams;
  prefer: string;
  body: unknown;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

function harness(handler: (req: Req) => Response) {
  const requests: Req[] = [];
  const opLogs: DbLogRecord[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const req: Req = {
      method: (init?.method ?? "GET").toUpperCase(),
      table: url.pathname.replace("/rest/v1/", ""),
      params: url.searchParams,
      prefer: headers.get("prefer") ?? "",
      body: typeof init?.body === "string" && init.body !== "" ? (JSON.parse(init.body) as unknown) : undefined,
    };
    requests.push(req);
    return handler(req);
  }) as typeof fetch;
  const client = createDbClient({ env: ENV, fetchImpl, logger: () => undefined, sleep: async () => undefined, maxAttempts: 2 });
  const db = postgresDb({ client, logger: (r) => opLogs.push(r) });
  return { db, requests, opLogs };
}

async function caught(promise: Promise<unknown>): Promise<DbError> {
  const error = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  return error as DbError;
}

const photoRaw = (overrides: Record<string, unknown> = {}) => ({
  id: PHOTO_ID,
  provider: "pexels",
  provider_photo_id: "2014422",
  pack: "trades_emergency",
  subject_id: "storm-clouds",
  kind: "atmosphere",
  alt_text: "Dark storm clouds across the sky.",
  content_type: "image/jpeg",
  width: 3000,
  height: 2000,
  provider_page_url: "https://www.pexels.com/photo/2014422/",
  photographer_name: SECRET_NAME,
  photographer_url: "https://www.pexels.com/@a",
  license_name: "Pexels License",
  terms_url: "https://www.pexels.com/terms-of-service/",
  terms_version: "Last updated: November 15th, 2024",
  terms_read_on: "2026-09-25",
  retrieved_at: T,
  source_url: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
  source_sha256: "c".repeat(64),
  storage_path: `stock-photos/${PHOTO_ID}/source.jpg`,
  status: "pending",
  reviewed_at: null,
  reviewed_by: null,
  review_attestation: null,
  withdrawn_at: null,
  withdrawn_by: null,
  withdraw_reason: null,
  created_at: T,
  ...overrides,
});

const INSERT: StockPhotoInsert = {
  id: PHOTO_ID,
  provider: "pexels",
  providerPhotoId: "2014422",
  pack: "trades_emergency",
  subjectId: "storm-clouds",
  kind: "atmosphere",
  altText: "Dark storm clouds across the sky.",
  contentType: "image/jpeg",
  width: 3000,
  height: 2000,
  providerPageUrl: "https://www.pexels.com/photo/2014422/",
  photographerName: SECRET_NAME,
  photographerUrl: "https://www.pexels.com/@a",
  licenseName: "Pexels License",
  termsUrl: "https://www.pexels.com/terms-of-service/",
  termsVersion: "Last updated: November 15th, 2024",
  termsReadOn: "2026-09-25",
  retrievedAt: "2026-09-25T12:00:00.123Z",
  sourceUrl: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
  sourceSha256: "c".repeat(64),
  storagePath: `stock-photos/${PHOTO_ID}/source.jpg`,
};

const mediaRaw = (overrides: Record<string, unknown> = {}) => ({
  id: MEDIA_ID,
  tenant_id: TENANT_ID,
  storage_path: `stock-photos/${PHOTO_ID}/source.jpg`,
  alt_text: "Dark storm clouds across the sky.",
  license: "pexels",
  attribution: `Photo by ${SECRET_NAME} on Pexels`,
  slot: "stock:atmosphere",
  stock_photo_id: PHOTO_ID,
  provider_photo_id: "2014422",
  provider_page_url: "https://www.pexels.com/photo/2014422/",
  photographer_name: SECRET_NAME,
  photographer_url: "https://www.pexels.com/@a",
  license_name: "Pexels License",
  terms_url: "https://www.pexels.com/terms-of-service/",
  terms_version: "Last updated: November 15th, 2024",
  terms_read_on: "2026-09-25",
  retrieved_at: T,
  source_url: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
  source_sha256: "c".repeat(64),
  review_status: "approved",
  reviewed_at: T,
  reviewed_by: "Brendan Operator",
  created_at: T,
  ...overrides,
});

const MEDIA_INSERT: StockMediaInsert = {
  license: "pexels",
  stockPhotoId: PHOTO_ID,
  storagePath: `stock-photos/${PHOTO_ID}/source.jpg`,
  altText: "Dark storm clouds across the sky.",
  attribution: `Photo by ${SECRET_NAME} on Pexels`,
  providerPhotoId: "2014422",
  providerPageUrl: "https://www.pexels.com/photo/2014422/",
  photographerName: SECRET_NAME,
  photographerUrl: "https://www.pexels.com/@a",
  licenseName: "Pexels License",
  termsUrl: "https://www.pexels.com/terms-of-service/",
  termsVersion: "Last updated: November 15th, 2024",
  termsReadOn: "2026-09-25",
  retrievedAt: "2026-09-25T12:00:00.123Z",
  sourceUrl: "https://images.pexels.com/photos/2014422/pexels-photo-2014422.jpeg",
  sourceSha256: "c".repeat(64),
  reviewStatus: "approved",
  reviewedAt: "2026-09-25T13:00:00.000Z",
  reviewedBy: "Brendan Operator",
};

const APPROVAL = { reviewedBy: "Brendan Operator", reviewedAt: "2026-09-25T13:00:00.000Z", attestation: "attested" };

describe("postgresDb stockPhotos: request shapes", () => {
  it("insertPending posts the provenance with ignore-duplicates on 0011's unique key, never a status or review field", async () => {
    const { db, requests } = harness(() => json([photoRaw()], 201));
    const result = await db.stockPhotos.insertPending(INSERT);
    expect(result.inserted).toBe(true);
    expect(result.photo).toMatchObject({ id: PHOTO_ID, status: "pending", termsReadOn: "2026-09-25", retrievedAt: "2026-09-25T12:00:00.123Z" });
    const [req] = requests;
    expect(req).toMatchObject({ method: "POST", table: STOCK_PHOTOS_TABLE });
    expect(req?.params.get("on_conflict")).toBe("provider,provider_photo_id,pack");
    expect(req?.prefer).toContain("resolution=ignore-duplicates");
    expect(req?.prefer).toContain("return=representation");
    const body = req?.body as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(
      [
        "alt_text",
        "content_type",
        "height",
        "id",
        "kind",
        "license_name",
        "pack",
        "photographer_name",
        "photographer_url",
        "provider",
        "provider_page_url",
        "provider_photo_id",
        "retrieved_at",
        "source_sha256",
        "source_url",
        "storage_path",
        "subject_id",
        "terms_read_on",
        "terms_url",
        "terms_version",
        "width",
      ].sort(),
    );
  });

  it("an ignored insert re-reads by key and answers inserted: false with the stored row", async () => {
    const { db, requests } = harness((req) => (req.method === "POST" ? json([], 201) : json(photoRaw({ id: "0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d" }))));
    const result = await db.stockPhotos.insertPending(INSERT);
    expect(result.inserted).toBe(false);
    expect(result.photo.id).toBe("0a0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d");
    const read = requests[1];
    expect(read?.method).toBe("GET");
    expect(read?.params.get("provider")).toBe("eq.pexels");
    expect(read?.params.get("provider_photo_id")).toBe("eq.2014422");
    expect(read?.params.get("pack")).toBe("eq.trades_emergency");
  });

  it("refuses provider fake before any request", async () => {
    const { db, requests } = harness(() => json([]));
    const error = await caught(db.stockPhotos.insertPending({ ...INSERT, provider: "fake" }));
    expect(error.kind).toBe("invalid_request");
    expect(requests).toEqual([]);
    expect(await db.stockPhotos.findByProviderPhoto("fake", "1", "trades_emergency")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("approve PATCHes filtered on id and status=pending with exactly the review columns", async () => {
    const { db, requests } = harness(() => json([photoRaw({ status: "approved", reviewed_by: "Brendan Operator", reviewed_at: T, review_attestation: "attested" })]));
    const row = await db.stockPhotos.approve(PHOTO_ID, APPROVAL);
    expect(row.status).toBe("approved");
    const [req] = requests;
    expect(req?.method).toBe("PATCH");
    expect(req?.params.get("id")).toBe(`eq.${PHOTO_ID}`);
    expect(req?.params.get("status")).toBe("eq.pending");
    expect(req?.body).toEqual({ status: "approved", reviewed_by: "Brendan Operator", reviewed_at: APPROVAL.reviewedAt, review_attestation: "attested" });
  });

  it("withdraw is filtered on status=approved and sends no review column (the trigger keeps the approval)", async () => {
    const { db, requests } = harness(() => json([photoRaw({ status: "withdrawn", reviewed_by: "B O", reviewed_at: T, review_attestation: "a", withdrawn_by: "B O", withdrawn_at: T })]));
    await db.stockPhotos.withdraw(PHOTO_ID, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt });
    expect(requests[0]?.params.get("status")).toBe("eq.approved");
    expect(requests[0]?.body).toEqual({ status: "withdrawn", withdrawn_by: "B O", withdrawn_at: APPROVAL.reviewedAt });
  });

  it("withdraw with a reason code writes withdraw_reason in the same PATCH and reads it back (0020, SR1)", async () => {
    const { db, requests } = harness(() =>
      json([photoRaw({ status: "withdrawn", reviewed_by: "B O", reviewed_at: T, review_attestation: "a", withdrawn_by: "B O", withdrawn_at: T, withdraw_reason: "rights_request" })]),
    );
    const row = await db.stockPhotos.withdraw(PHOTO_ID, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason: "rights_request" });
    expect(row.withdrawReason).toBe("rights_request");
    expect(requests[0]?.body).toEqual({ status: "withdrawn", withdrawn_by: "B O", withdrawn_at: APPROVAL.reviewedAt, withdraw_reason: "rights_request" });
    expect(requests[0]?.params.get("select")).toContain("withdraw_reason");
  });

  it("a reason that is not one of the three codes sends nothing and never quotes the value", async () => {
    const { db, requests } = harness(() => json([]));
    for (const reason of ["taste", "RIGHTS_REQUEST", "", "letter from Jane Claimant"]) {
      const error = await caught(db.stockPhotos.withdraw(PHOTO_ID, { withdrawnBy: "B O", withdrawnAt: APPROVAL.reviewedAt, reason }));
      expect(error.kind, reason).toBe("invalid_request");
      expect(error.message).not.toContain("Jane Claimant");
    }
    expect(requests).toEqual([]);
  });

  it("a row whose withdraw_reason is not a code, or is missing from the select, is malformed", async () => {
    const free = harness(() => json(photoRaw({ withdraw_reason: "taste" })));
    expect((await caught(free.db.stockPhotos.findByProviderPhoto("pexels", "1", "trades_emergency"))).kind).toBe("malformed_response");
    const { withdraw_reason: _gone, ...without } = photoRaw();
    const missing = harness(() => json(without));
    expect((await caught(missing.db.stockPhotos.findByProviderPhoto("pexels", "1", "trades_emergency"))).kind).toBe("malformed_response");
  });

  it("zero rows updated is not_found when the id is unknown and conflict when the status is wrong", async () => {
    const unknown = harness((req) => (req.method === "PATCH" ? json([]) : json(null)));
    expect((await caught(unknown.db.stockPhotos.reject(PHOTO_ID, APPROVAL))).kind).toBe("not_found");
    const wrong = harness((req) => (req.method === "PATCH" ? json([]) : json(photoRaw({ status: "rejected", reviewed_by: "B", reviewed_at: T }))));
    const error = await caught(wrong.db.stockPhotos.approve(PHOTO_ID, APPROVAL));
    expect(error.kind).toBe("conflict");
    expect(error.op).toBe("stockPhotos.approve");
  });

  it("maps 0011's trigger raise (P0001) to conflict, carrying no text from it", async () => {
    const { db } = harness(() =>
      json({ code: "P0001", message: `stockPhotos: status approved to approved is not a permitted move ${SECRET_NAME}`, details: null, hint: null }, 400),
    );
    const error = await caught(db.stockPhotos.approve(PHOTO_ID, APPROVAL));
    expect(error).toMatchObject({ kind: "conflict", code: "P0001" });
    expect(error.message).not.toContain(SECRET_NAME);
    expect(error.message).not.toContain("permitted move");
  });

  it("refuses a blank actor or bad time and a malformed id with no request", async () => {
    const { db, requests } = harness(() => json([]));
    expect((await caught(db.stockPhotos.approve(PHOTO_ID, { ...APPROVAL, attestation: " " }))).kind).toBe("invalid_request");
    expect((await caught(db.stockPhotos.withdraw(PHOTO_ID, { withdrawnBy: "B", withdrawnAt: "soon" }))).kind).toBe("invalid_request");
    expect((await caught(db.stockPhotos.approve("x", APPROVAL))).kind).toBe("not_found");
    expect(await db.stockPhotos.getById("x")).toBeNull();
    expect(requests).toEqual([]);
  });

  it("listApproved and listAll ask for their filters and orders, paged", async () => {
    const { db, requests } = harness(() => json([photoRaw({ status: "approved", reviewed_by: "B", reviewed_at: T, review_attestation: "a" })]));
    expect((await db.stockPhotos.listApproved("trades_emergency", "atmosphere")).length).toBe(1);
    expect(requests[0]?.params.get("pack")).toBe("eq.trades_emergency");
    expect(requests[0]?.params.get("kind")).toBe("eq.atmosphere");
    expect(requests[0]?.params.get("status")).toBe("eq.approved");
    expect(requests[0]?.params.get("order")).toBe("id.asc");
    expect(requests[0]?.params.get("offset")).toBe("0");
    await db.stockPhotos.listAll();
    expect(requests[1]?.params.get("order")).toBe("pack.asc,subject_id.asc,created_at.asc,id.asc");
    expect(requests[1]?.params.get("status")).toBeNull();
  });

  it("a row that is not 0011's shape is malformed_response, naming the column and not the value", async () => {
    const { db } = harness(() => json(photoRaw({ provider: "fake", photographer_name: SECRET_NAME })));
    const error = await caught(db.stockPhotos.getById(PHOTO_ID));
    expect(error.kind).toBe("malformed_response");
    expect(error.message).toContain("provider");
    expect(error.message).not.toContain(SECRET_NAME);
  });
});

describe("postgresDb stockMedia: request shapes", () => {
  const tenantThen = (then: (req: Req) => Response) => (req: Req) => (req.table === "tenants" ? json({ id: TENANT_ID }) : then(req));

  it("insertFromLibrary resolves the tenant, checks for the row, then posts the copy keyed on a fresh id", async () => {
    const { db, requests } = harness(tenantThen((req) => (req.method === "GET" ? json(null) : json([mediaRaw()], 201))));
    const result = await db.stockMedia.insertFromLibrary("alpha-drains", MEDIA_INSERT);
    expect(result.inserted).toBe(true);
    expect(result.media).toMatchObject({ id: MEDIA_ID, slug: "alpha-drains", slot: "stock:atmosphere", reviewStatus: "approved" });
    const [tenant, check, post] = requests;
    expect(tenant?.params.get("slug")).toBe("eq.alpha-drains");
    expect(check?.table).toBe("media");
    expect(check?.params.get("tenant_id")).toBe(`eq.${TENANT_ID}`);
    expect(check?.params.get("license")).toBe("eq.pexels");
    expect(check?.params.get("provider_photo_id")).toBe("eq.2014422");
    expect(post?.method).toBe("POST");
    expect(post?.params.get("on_conflict")).toBe("id");
    expect(post?.prefer).toContain("resolution=ignore-duplicates");
    const body = post?.body as Record<string, unknown>;
    expect(body).toMatchObject({
      tenant_id: TENANT_ID,
      license: "pexels",
      slot: "stock:atmosphere",
      stock_photo_id: PHOTO_ID,
      review_status: "approved",
      consent_grant_id: null,
      terms_read_on: "2026-09-25",
    });
    expect(typeof body.id).toBe("string");
    expect(body.id).not.toBe(MEDIA_ID);
  });

  it("an existing (tenant, photo) row answers inserted: false with no write", async () => {
    const { db, requests } = harness(tenantThen(() => json(mediaRaw())));
    const result = await db.stockMedia.insertFromLibrary("alpha-drains", MEDIA_INSERT);
    expect(result).toMatchObject({ inserted: false, media: { id: MEDIA_ID } });
    expect(requests.map((r) => r.method)).toEqual(["GET", "GET"]);
  });

  it("a concurrent placement (23505 on media_pexels_one_per_tenant) re-reads and answers inserted: false", async () => {
    let reads = 0;
    const { db } = harness(
      tenantThen((req) => {
        if (req.method === "POST") {
          return json({ code: "23505", message: 'duplicate key value violates unique constraint "media_pexels_one_per_tenant"', details: `Key (tenant_id)=(${SECRET_NAME})` }, 409);
        }
        reads += 1;
        return json(reads === 1 ? null : mediaRaw());
      }),
    );
    const result = await db.stockMedia.insertFromLibrary("alpha-drains", MEDIA_INSERT);
    expect(result).toMatchObject({ inserted: false, media: { id: MEDIA_ID } });
  });

  it("any other 23505 still fails, as conflict", async () => {
    const { db } = harness(tenantThen((req) => (req.method === "POST" ? json({ code: "23505", message: 'violates unique constraint "media_pkey"' }, 409) : json(null))));
    const error = await caught(db.stockMedia.insertFromLibrary("alpha-drains", MEDIA_INSERT));
    expect(error).toMatchObject({ kind: "conflict", constraint: "media_pkey" });
  });

  it("refuses licence fake and an unknown slug", async () => {
    const fake = harness(() => json([]));
    expect((await caught(fake.db.stockMedia.insertFromLibrary("alpha-drains", { ...MEDIA_INSERT, license: "fake" }))).kind).toBe("invalid_request");
    expect(fake.requests).toEqual([]);
    const unknown = harness(() => json(null));
    expect((await caught(unknown.db.stockMedia.insertFromLibrary("nobody", MEDIA_INSERT))).kind).toBe("not_found");
  });

  it("listBySlug filters on the tenant's slug and the licence", async () => {
    const { db, requests } = harness(() => json([{ ...mediaRaw(), tenants: { slug: "alpha-drains" } }]));
    const rows = await db.stockMedia.listBySlug("alpha-drains");
    expect(rows[0]?.slug).toBe("alpha-drains");
    expect(requests[0]?.params.get("select")).toContain("tenants!inner(slug)");
    expect(requests[0]?.params.get("tenants.slug")).toBe("eq.alpha-drains");
    expect(requests[0]?.params.get("license")).toBe("eq.pexels");
    expect(requests[0]?.params.get("order")).toBe("created_at.asc,id.asc");
  });

  it("listForOps selects slug, id and status only, for one photo across tenants, sorted by slug", async () => {
    const { db, requests } = harness(() =>
      json([
        { id: "ffffffff-ffff-4fff-8fff-ffffffffffff", review_status: "approved", tenants: { slug: "bravo-heating" } },
        { id: MEDIA_ID, review_status: "withdrawn", tenants: { slug: "alpha-drains" } },
      ]),
    );
    expect(await db.stockMedia.listForOps({ stockPhotoId: PHOTO_ID })).toEqual([
      { slug: "alpha-drains", mediaId: MEDIA_ID, reviewStatus: "withdrawn" },
      { slug: "bravo-heating", mediaId: "ffffffff-ffff-4fff-8fff-ffffffffffff", reviewStatus: "approved" },
    ]);
    expect(requests[0]?.params.get("select")).toBe("id,review_status,tenants!inner(slug)");
    expect(requests[0]?.params.get("stock_photo_id")).toBe(`eq.${PHOTO_ID}`);
    expect(requests[0]?.params.get("license")).toBe("eq.pexels");
    expect(await db.stockMedia.listForOps({ stockPhotoId: "x" })).toEqual([]);
    expect(requests.length).toBe(1);
  });

  it("markWithdrawn PATCHes approved pexels rows of one photo to withdrawn and returns the count", async () => {
    const { db, requests } = harness(() => json([{ id: MEDIA_ID }, { id: "ffffffff-ffff-4fff-8fff-ffffffffffff" }]));
    expect(await db.stockMedia.markWithdrawn(PHOTO_ID)).toEqual({ updated: 2 });
    const [req] = requests;
    expect(req?.method).toBe("PATCH");
    expect(req?.body).toEqual({ review_status: "withdrawn" });
    expect(req?.params.get("stock_photo_id")).toBe(`eq.${PHOTO_ID}`);
    expect(req?.params.get("license")).toBe("eq.pexels");
    expect(req?.params.get("review_status")).toBe("eq.approved");
    expect(await db.stockMedia.markWithdrawn("x")).toEqual({ updated: 0 });
    expect(requests.length).toBe(1);
  });

  it("a CHECK failure is constraint by name, and the failing row never reaches the error or the log", async () => {
    const { db, opLogs } = harness(
      tenantThen((req) =>
        req.method === "GET"
          ? json(null)
          : json(
              {
                code: "23514",
                message: 'new row for relation "media" violates check constraint "media_pexels_provenance"',
                details: `Failing row contains (${SECRET_NAME}, https://www.pexels.com/@a).`,
              },
              400,
            ),
      ),
    );
    const error = await caught(db.stockMedia.insertFromLibrary("alpha-drains", MEDIA_INSERT));
    expect(error).toMatchObject({ kind: "constraint", code: "23514", constraint: "media_pexels_provenance" });
    expect(error.message).not.toContain(SECRET_NAME);
    expect(JSON.stringify(opLogs)).not.toContain(SECRET_NAME);
    expect(JSON.stringify(opLogs)).not.toContain("alpha-drains");
  });
});
