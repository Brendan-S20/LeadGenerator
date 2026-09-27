/**
 * One behavioural contract for the owner photo tables (0012), run against
 * both implementations: `photos-fake.test.ts` over `fakeDb`, and
 * `photos.pg.test.ts` over the real `postgresDb` on scratch Postgres with
 * 0012 applied. A case that passes on one and fails on the other is a parity
 * bug in the fake or an adapter bug. Test support only: nothing in the app
 * imports this file.
 */

import { createHash } from "node:crypto";
import { expect, it } from "vitest";
import { DbError } from "./errors";
import { ACTION_LOG_CLASSES, type ActionLogClass, type Db, type OwnerMediaInsert, type PhotoRequestMint } from "./types";

export interface PhotoContractSetup {
  /** A fresh, empty database for one case. */
  db(): Db | Promise<Db>;
  /** Makes these tenants and accounts exist; returns tenant ids by slug. */
  seed(db: Db, slugs: readonly string[], accountIds: readonly string[]): Promise<Record<string, string>>;
}

const A = "alpha-drains";
const B = "bravo-heating";
const ACCOUNT_A = "acct_alpha_0001";
const ACCOUNT_B = "acct_bravo_0001";
const DAY = 24 * 60 * 60 * 1000;

let counter = 0;
function uuid(): string {
  counter += 1;
  const hex = createHash("sha256").update(`photos-contract-${counter}-${Math.random()}`).digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}
const digest = (label: string) => createHash("sha256").update(label).digest("hex");

function mintInput(overrides: Partial<PhotoRequestMint> = {}): PhotoRequestMint {
  const createdAt = new Date(Date.now() - 60_000).toISOString();
  return {
    id: uuid(),
    pack: "trades_replacement",
    accountId: ACCOUNT_A,
    tokenSha256: digest(`token-${uuid()}`),
    createdAt,
    expiresAt: new Date(Date.parse(createdAt) + 14 * DAY).toISOString(),
    maxPhotos: 24,
    ...overrides,
  };
}

async function refusal(run: () => Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

/** A live, consented link for a tenant, the state an upload needs. */
async function consentedLink(db: Db, slug: string, accountId: string) {
  const { request } = await db.photoRequests.mint(slug, mintInput({ accountId }));
  const grant = await db.sitePhotoGrants.insert(slug, {
    id: uuid(),
    grantedBy: `photo_link:${request.id} account:${accountId}`,
    grantedAt: new Date().toISOString(),
    evidence: "These photos are for Alpha Drains's website. [wording v1]",
  });
  const attached = await db.photoRequests.attachGrant(slug, request.id, grant.id);
  return { request: attached, grant };
}

function photo(tenantId: string, requestId: string, grantId: string, overrides: Partial<OwnerMediaInsert> = {}): OwnerMediaInsert {
  const id = overrides.id ?? uuid();
  return {
    id,
    slot: "crew",
    storagePath: `owner-photos/${tenantId}/${id}/master.jpg`,
    altText: "Alpha Drains crew on a job",
    consentGrantId: grantId,
    photoRequestId: requestId,
    width: 2560,
    height: 1920,
    bytes: 812_345,
    contentSha256: digest(`bytes-${id}`),
    clientUploadId: null,
    ...overrides,
  };
}

export function photoTablesContract(setup: PhotoContractSetup): void {
  async function fresh() {
    const db = await setup.db();
    const ids = await setup.seed(db, [A, B], [ACCOUNT_A, ACCOUNT_B]);
    return { db, idA: ids[A] as string, idB: ids[B] as string };
  }

  it("mint supersedes the tenant's open link and only that tenant's; the digest finds the row, never the plaintext", async () => {
    const { db, idA } = await fresh();
    const firstInput = mintInput();
    const first = await db.photoRequests.mint(A, firstInput);
    expect(first.superseded).toBe(0);
    expect(first.request).toMatchObject({ slug: A, tenantId: idA, completedAt: null, revokedAt: null, supersededAt: null, consentGrantId: null, maxPhotos: 24 });
    expect(Object.keys(first.request)).not.toContain("tokenSha256");
    expect(await db.photoRequests.getByTokenSha256(firstInput.tokenSha256)).toEqual(first.request);
    const other = await db.photoRequests.mint(B, mintInput({ accountId: ACCOUNT_B }));

    const secondInput = mintInput({ createdAt: new Date(Date.now() - 30_000).toISOString() });
    const second = await db.photoRequests.mint(A, secondInput);
    expect(second.superseded).toBe(1);
    expect(await db.photoRequests.getByTokenSha256(secondInput.tokenSha256)).toEqual(second.request);
    expect((await db.photoRequests.getByTokenSha256(firstInput.tokenSha256))?.supersededAt).toBe(second.request.createdAt);
    // Bravo's link is untouched by Alpha's mint.
    expect((await db.photoRequests.getByTokenSha256(digest("never minted")))).toBeNull();
    expect((await db.photoRequests.markDone(B, other.request.id, new Date().toISOString())).supersededAt).toBeNull();
    expect(await db.photoRequests.getByTokenSha256("not-a-digest")).toBeNull();
  });

  it("mint refuses what 0012 refuses: a bad digest, cap or expiry, an unknown account or slug, a reused digest", async () => {
    const { db } = await fresh();
    for (const [overrides, constraint] of [
      [{ tokenSha256: "abc" }, "photo_requests_token_sha256_shape"],
      [{ maxPhotos: 25 }, "photo_requests_max_photos_range"],
      [{ maxPhotos: 0 }, "photo_requests_max_photos_range"],
      [{ expiresAt: new Date(Date.now() + 20 * DAY).toISOString() }, "photo_requests_ttl_cap"],
    ] as const) {
      const error = await refusal(() => db.photoRequests.mint(A, mintInput(overrides)), "constraint");
      expect(error.constraint).toBe(constraint);
    }
    const fk = await refusal(() => db.photoRequests.mint(A, mintInput({ accountId: "acct_nobody" })), "constraint");
    expect(fk).toMatchObject({ code: "23503", constraint: "photo_requests_account_id_fkey" });
    await refusal(() => db.photoRequests.mint("nobody-here", mintInput()), "not_found");
    const input = mintInput();
    await db.photoRequests.mint(A, input);
    const dup = await refusal(() => db.photoRequests.mint(B, mintInput({ accountId: ACCOUNT_B, tokenSha256: input.tokenSha256 })), "conflict");
    expect(dup.constraint).toBe("photo_requests_token_sha256_key");
  });

  it("attachGrant takes only a live site_photos grant of the same tenant naming this link", async () => {
    const { db } = await fresh();
    const { request } = await db.photoRequests.mint(A, mintInput());
    const naming = (id: string) => `photo_link:${id} account:${ACCOUNT_A}`;
    const wrongLink = await db.sitePhotoGrants.insert(A, { id: uuid(), grantedBy: naming(uuid()), grantedAt: new Date().toISOString(), evidence: "w" });
    await refusal(() => db.photoRequests.attachGrant(A, request.id, wrongLink.id), "refused");
    const otherTenant = await db.sitePhotoGrants.insert(B, { id: uuid(), grantedBy: naming(request.id), grantedAt: new Date().toISOString(), evidence: "w" });
    await refusal(() => db.photoRequests.attachGrant(A, request.id, otherTenant.id), "refused");
    await refusal(() => db.photoRequests.attachGrant(A, request.id, uuid()), "refused");
    // Another tenant's slug cannot reach the link at all.
    await refusal(() => db.photoRequests.attachGrant(B, request.id, otherTenant.id), "not_found");

    const good = await db.sitePhotoGrants.insert(A, { id: uuid(), grantedBy: naming(request.id), grantedAt: new Date().toISOString(), evidence: "w" });
    expect(good).toMatchObject({ slug: A, class: "site_photos", method: "photo_link", revokedAt: null });
    const attached = await db.photoRequests.attachGrant(A, request.id, good.id);
    expect(attached.consentGrantId).toBe(good.id);
    expect(await db.photoRequests.attachGrant(A, request.id, good.id)).toEqual(attached);
  });

  it("grants: class and method are the namespace's; a read never crosses tenants; a repeated id is conflict", async () => {
    const { db } = await fresh();
    const input = { id: uuid(), grantedBy: "photo_link:x account:y", grantedAt: "2026-09-25T12:00:00.000Z", evidence: "exact words v1" };
    const grant = await db.sitePhotoGrants.insert(A, input);
    expect(grant).toEqual({ ...input, tenantId: grant.tenantId, slug: A, class: "site_photos", method: "photo_link", revokedAt: null });
    expect(await db.sitePhotoGrants.getById(A, input.id)).toEqual(grant);
    expect(await db.sitePhotoGrants.getById(B, input.id)).toBeNull();
    expect(await db.sitePhotoGrants.getById("nobody-here", input.id)).toBeNull();
    expect(await db.sitePhotoGrants.getById(A, "nope")).toBeNull();
    await refusal(() => db.sitePhotoGrants.insert(A, input), "conflict");
  });

  it("markDone is set once; revokeOpen counts open links of the one tenant", async () => {
    const { db } = await fresh();
    const { request } = await db.photoRequests.mint(A, mintInput());
    const done = await db.photoRequests.markDone(A, request.id, "2026-09-25T12:00:00.000Z");
    expect(done.completedAt).toBe("2026-09-25T12:00:00.000Z");
    expect(await db.photoRequests.markDone(A, request.id, "2026-09-26T12:00:00.000Z")).toEqual(done);
    await refusal(() => db.photoRequests.markDone(B, request.id, "2026-09-26T12:00:00.000Z"), "not_found");
    await refusal(() => db.photoRequests.markDone(A, uuid(), "2026-09-26T12:00:00.000Z"), "not_found");

    await db.photoRequests.mint(A, mintInput());
    await db.photoRequests.mint(B, mintInput({ accountId: ACCOUNT_B }));
    expect(await db.photoRequests.revokeOpen(A, "2026-09-25T13:00:00.000Z")).toEqual({ revoked: 1 });
    expect(await db.photoRequests.revokeOpen(A, "2026-09-25T13:00:00.000Z")).toEqual({ revoked: 0 });
    await refusal(() => db.photoRequests.revokeOpen("nobody-here", "2026-09-25T13:00:00.000Z"), "not_found");
  });

  it("insertPending lands a pending owner row, idempotent by content digest and by client upload id", async () => {
    const { db, idA } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    const input = photo(idA, request.id, grant.id, { clientUploadId: "client_upload_0001" });
    const first = await db.ownerMedia.insertPending(A, input);
    expect(first.inserted).toBe(true);
    expect(first.media).toMatchObject({
      id: input.id,
      slug: A,
      tenantId: idA,
      license: "owner_upload",
      reviewStatus: "pending",
      reviewedAt: null,
      reviewedBy: null,
      storagePath: input.storagePath,
      width: 2560,
      height: 1920,
      bytes: 812_345,
      contentSha256: input.contentSha256,
      clientUploadId: "client_upload_0001",
    });
    expect(await db.ownerMedia.insertPending(A, { ...input, id: uuid() })).toEqual({ inserted: false, media: first.media });
    const retry = photo(idA, request.id, grant.id, { clientUploadId: "client_upload_0001" });
    expect(await db.ownerMedia.insertPending(A, retry)).toEqual({ inserted: false, media: first.media });
    expect(await db.ownerMedia.getById(A, input.id)).toEqual(first.media);
    expect(await db.ownerMedia.findByContentSha256(A, input.contentSha256)).toEqual(first.media);
    expect(await db.ownerMedia.listByRequest(A, request.id)).toEqual([first.media]);
    expect(await db.ownerMedia.countLive(A)).toBe(1);
    // Nothing of Alpha's through Bravo's slug.
    expect(await db.ownerMedia.getById(B, input.id)).toBeNull();
    expect(await db.ownerMedia.findByContentSha256(B, input.contentSha256)).toBeNull();
    expect(await db.ownerMedia.listByRequest(B, request.id)).toEqual([]);
    expect(await db.ownerMedia.countLive(B)).toBe(0);
    expect(await db.ownerMedia.countLive("nobody-here")).toBe(0);
  });

  it("insertPending is refused on a dead link, another tenant's link, a stale grant, or a storage path that is not the row's own", async () => {
    const { db, idA, idB } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    // Tenant B cannot write under A's link, nor A's photo under B.
    await refusal(() => db.ownerMedia.insertPending(B, photo(idB, request.id, grant.id)), "refused");
    // A grant that is not the link's current one.
    await refusal(() => db.ownerMedia.insertPending(A, photo(idA, request.id, uuid())), "refused");
    // The master path must be owner-photos/<own tenant>/<own id>/master.jpg.
    const wrongPath = photo(idA, request.id, grant.id);
    const error = await refusal(() => db.ownerMedia.insertPending(A, { ...wrongPath, storagePath: `owner-photos/${idB}/${wrongPath.id}/master.jpg` }), "constraint");
    expect(error.constraint).toBe("media_owner_upload_record");
    const small = await refusal(() => db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { width: 700, height: 500 })), "constraint");
    expect(small.constraint).toBe("media_owner_upload_record");

    await db.photoRequests.markDone(A, request.id, new Date().toISOString());
    await refusal(() => db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id)), "refused");

    // One clock read: two reads a millisecond apart make the span 14 days
    // plus 1 ms, which the TTL cap refuses before the link is ever expired.
    const t = Date.now();
    const expired = await db.photoRequests.mint(A, mintInput({ createdAt: new Date(t - 15 * DAY).toISOString(), expiresAt: new Date(t - DAY).toISOString() }));
    await refusal(() => db.ownerMedia.insertPending(A, photo(idA, expired.request.id, grant.id)), "refused");
    expect(await db.ownerMedia.countLive(A)).toBe(0);
  });

  it("the caps: 3 per slot on one link, and a smaller link cap, refused by the guard", async () => {
    const { db, idA } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    for (let i = 0; i < 3; i += 1) expect((await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id))).inserted).toBe(true);
    await refusal(() => db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id)), "refused");
    expect((await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { slot: "truck" }))).inserted).toBe(true);

    const small = await db.photoRequests.mint(A, mintInput({ maxPhotos: 1 }));
    const smallGrant = await db.sitePhotoGrants.insert(A, {
      id: uuid(),
      grantedBy: `photo_link:${small.request.id} account:${ACCOUNT_A}`,
      grantedAt: new Date().toISOString(),
      evidence: "w",
    });
    await db.photoRequests.attachGrant(A, small.request.id, smallGrant.id);
    expect((await db.ownerMedia.insertPending(A, photo(idA, small.request.id, smallGrant.id))).inserted).toBe(true);
    await refusal(() => db.ownerMedia.insertPending(A, photo(idA, small.request.id, smallGrant.id, { slot: "yard" })), "refused");
    expect(await db.ownerMedia.countLive(A)).toBe(5);
    expect((await db.ownerMedia.listByRequest(A, request.id)).map((m) => m.slot)).toEqual(["crew", "crew", "crew", "truck"]);
  });

  it("markWithdrawn is terminal, records who and when, and never reaches another tenant's photo", async () => {
    const { db, idA } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    const { media } = await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id));
    const act = { withdrawnBy: "Brendan Operator", at: "2026-09-25T14:00:00.000Z" };
    await refusal(() => db.ownerMedia.markWithdrawn(B, media.id, act), "not_found");
    await refusal(() => db.ownerMedia.markWithdrawn(A, uuid(), act), "not_found");
    await refusal(() => db.ownerMedia.markWithdrawn(A, media.id, { withdrawnBy: " ", at: act.at }), "invalid_request");
    const withdrawn = await db.ownerMedia.markWithdrawn(A, media.id, act);
    expect(withdrawn).toMatchObject({ reviewStatus: "withdrawn", reviewedBy: act.withdrawnBy, reviewedAt: act.at });
    expect(await db.ownerMedia.markWithdrawn(A, media.id, { ...act, at: "2026-09-26T00:00:00.000Z" })).toEqual(withdrawn);
    expect(await db.ownerMedia.countLive(A)).toBe(0);
  });

  // ------------------------------------------------ slice B: review, actions

  const act = (at = "2026-09-25T15:00:00.000Z") => ({ reviewedBy: "Brendan Operator", at });

  it("approve and reject move only from pending, record who and when, repeat as a no-op, and never cross tenants", async () => {
    const { db, idA } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    const one = (await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { slot: "crew" }))).media;
    const two = (await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { slot: "truck" }))).media;
    const three = (await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { slot: "yard" }))).media;

    await refusal(() => db.ownerMedia.approve(B, one.id, act()), "not_found");
    await refusal(() => db.ownerMedia.approve(A, uuid(), act()), "not_found");
    await refusal(() => db.ownerMedia.approve(A, "not-a-uuid", act()), "not_found");
    await refusal(() => db.ownerMedia.approve("nobody-here", one.id, act()), "not_found");
    await refusal(() => db.ownerMedia.approve(A, one.id, { reviewedBy: " ", at: act().at }), "invalid_request");
    await refusal(() => db.ownerMedia.reject(A, one.id, { reviewedBy: "Brendan Operator", at: "yesterday" }), "invalid_request");

    const approved = await db.ownerMedia.approve(A, one.id, act());
    expect(approved).toEqual({ ...one, reviewStatus: "approved", reviewedBy: "Brendan Operator", reviewedAt: "2026-09-25T15:00:00.000Z" });
    expect(await db.ownerMedia.approve(A, one.id, act("2026-09-26T00:00:00.000Z"))).toEqual(approved);
    // An approved photo may be on a site: taking it off is a withdraw, never a reject.
    await refusal(() => db.ownerMedia.reject(A, one.id, act()), "conflict");

    const rejected = await db.ownerMedia.reject(A, two.id, act());
    expect(rejected).toMatchObject({ reviewStatus: "rejected", reviewedBy: "Brendan Operator" });
    expect(await db.ownerMedia.reject(A, two.id, act("2026-09-26T00:00:00.000Z"))).toEqual(rejected);
    await refusal(() => db.ownerMedia.approve(A, two.id, act()), "conflict");

    await db.ownerMedia.markWithdrawn(A, three.id, { withdrawnBy: "Brendan Operator", at: act().at });
    await refusal(() => db.ownerMedia.approve(A, three.id, act()), "conflict");
    await refusal(() => db.ownerMedia.reject(A, three.id, act()), "conflict");

    expect((await db.ownerMedia.listByStatus(A, "approved")).map((m) => m.id)).toEqual([one.id]);
    expect((await db.ownerMedia.listByStatus(A, "rejected")).map((m) => m.id)).toEqual([two.id]);
    expect((await db.ownerMedia.listByStatus(A, "withdrawn")).map((m) => m.id)).toEqual([three.id]);
    expect(await db.ownerMedia.listByStatus(A, "pending")).toEqual([]);
    expect(await db.ownerMedia.listByStatus(B, "approved")).toEqual([]);
    expect(await db.ownerMedia.listByStatus("nobody-here", "approved")).toEqual([]);
    await refusal(() => db.ownerMedia.listByStatus(A, "live" as never), "invalid_request");
    // Approval leaves the live count alone; a rejection frees a place.
    expect(await db.ownerMedia.countLive(A)).toBe(1);
  });

  it("listByStatus is oldest first", async () => {
    const { db, idA } = await fresh();
    const { request, grant } = await consentedLink(db, A, ACCOUNT_A);
    const ids: string[] = [];
    for (const slot of ["crew", "truck", "yard"]) {
      ids.push((await db.ownerMedia.insertPending(A, photo(idA, request.id, grant.id, { slot }))).media.id);
      await new Promise((r) => setTimeout(r, 5));
    }
    expect((await db.ownerMedia.listByStatus(A, "pending")).map((m) => m.id)).toEqual(ids);
  });

  it("listForOps reads every tenant's photos in one status, by slug then oldest, with nothing that reaches the bytes", async () => {
    const { db, idA, idB } = await fresh();
    const a = await consentedLink(db, A, ACCOUNT_A);
    const b = await consentedLink(db, B, ACCOUNT_B);
    const b1 = (await db.ownerMedia.insertPending(B, photo(idB, b.request.id, b.grant.id))).media;
    await new Promise((r) => setTimeout(r, 5));
    const a1 = (await db.ownerMedia.insertPending(A, photo(idA, a.request.id, a.grant.id, { slot: "crew" }))).media;
    await new Promise((r) => setTimeout(r, 5));
    const a2 = (await db.ownerMedia.insertPending(A, photo(idA, a.request.id, a.grant.id, { slot: "truck" }))).media;
    await db.ownerMedia.approve(A, a2.id, act());

    const pending = await db.ownerMedia.listForOps({ reviewStatus: "pending" });
    expect(pending.map((r) => [r.slug, r.mediaId])).toEqual([
      [A, a1.id],
      [B, b1.id],
    ]);
    expect(pending[0]).toEqual({
      slug: A,
      mediaId: a1.id,
      slot: "crew",
      width: 2560,
      height: 1920,
      bytes: 812_345,
      reviewStatus: "pending",
      photoRequestId: a.request.id,
      createdAt: a1.createdAt,
    });
    expect((await db.ownerMedia.listForOps({ reviewStatus: "approved" })).map((r) => r.mediaId)).toEqual([a2.id]);
    expect(await db.ownerMedia.listForOps({ reviewStatus: "rejected" })).toEqual([]);
    await refusal(() => db.ownerMedia.listForOps({ reviewStatus: "any" as never }), "invalid_request");
  });

  it("site_photos actions: the grant must be a site_photos grant of this tenant; append only; notifiedAt once", async () => {
    const { db } = await fresh();
    const a = await consentedLink(db, A, ACCOUNT_A);
    const b = await consentedLink(db, B, ACCOUNT_B);
    const input = {
      id: uuid(),
      consentGrantId: a.grant.id,
      action: "site_photos.promote",
      target: "site:v2",
      payload: { added: ["m1"], removed: [], version: 2 },
      performedAt: "2026-09-25T15:00:00.000Z",
    };

    await refusal(() => db.sitePhotoActions.insert(A, { ...input, consentGrantId: b.grant.id }), "refused");
    const fk = await refusal(() => db.sitePhotoActions.insert(A, { ...input, consentGrantId: uuid() }), "constraint");
    expect(fk).toMatchObject({ code: "23503", constraint: "action_log_consent_grant_id_fkey" });
    await refusal(() => db.sitePhotoActions.insert(A, { ...input, consentGrantId: "not-a-uuid" }), "constraint");
    await refusal(() => db.sitePhotoActions.insert("nobody-here", input), "not_found");
    await refusal(() => db.sitePhotoActions.insert(A, { ...input, id: "not-a-uuid" }), "constraint");
    expect(await db.sitePhotoActions.listBySlug(A)).toEqual([]);

    const row = await db.sitePhotoActions.insert(A, input);
    expect(row).toEqual({ ...input, tenantId: a.request.tenantId, slug: A, class: "site_photos", notifiedAt: null });
    await refusal(() => db.sitePhotoActions.insert(A, input), "conflict");

    const second = await db.sitePhotoActions.insert(A, { ...input, id: uuid(), payload: null, target: null, performedAt: "2026-09-25T16:00:00.000Z" });
    expect(second).toMatchObject({ payload: null, target: null });
    expect((await db.sitePhotoActions.listBySlug(A)).map((r) => r.id)).toEqual([row.id, second.id]);
    expect(await db.sitePhotoActions.listBySlug(B)).toEqual([]);
    expect(await db.sitePhotoActions.listBySlug("nobody-here")).toEqual([]);

    await refusal(() => db.sitePhotoActions.markNotified(B, row.id, "2026-09-25T15:01:00.000Z"), "not_found");
    await refusal(() => db.sitePhotoActions.markNotified(A, uuid(), "2026-09-25T15:01:00.000Z"), "not_found");
    await refusal(() => db.sitePhotoActions.markNotified(A, row.id, "soon"), "invalid_request");
    const notified = await db.sitePhotoActions.markNotified(A, row.id, "2026-09-25T15:01:00.000Z");
    expect(notified).toEqual({ ...row, notifiedAt: "2026-09-25T15:01:00.000Z" });
    expect(await db.sitePhotoActions.markNotified(A, row.id, "2026-09-26T00:00:00.000Z")).toEqual(notified);
    expect((await db.sitePhotoActions.listBySlug(A))[0]).toEqual(notified);
  });
  it("listForOps (INV-8 O6, B3): every tenant's unnotified site_photos actions before a cutoff, oldest first, exactly id, slug, class and time", async () => {
    const { db } = await fresh();
    const a = await consentedLink(db, A, ACCOUNT_A);
    const b = await consentedLink(db, B, ACCOUNT_B);
    const act = (slug: string, grantId: string, performedAt: string, payload: unknown = { added: ["m1"], removed: [], note: "owner@alpha.example" }) =>
      db.sitePhotoActions.insert(slug, { id: uuid(), consentGrantId: grantId, action: "site_photos.promote", target: "site:v2", payload: payload as never, performedAt });

    const oldA = await act(A, a.grant.id, "2026-09-20T08:00:00.000Z");
    const oldB = await act(B, b.grant.id, "2026-09-20T09:00:00.000Z");
    const notifiedA = await act(A, a.grant.id, "2026-09-20T07:00:00.000Z");
    await db.sitePhotoActions.markNotified(A, notifiedA.id, "2026-09-20T07:05:00.000Z");
    const recentB = await act(B, b.grant.id, "2026-09-26T12:00:00.000Z");
    const atCutoff = await act(A, a.grant.id, "2026-09-25T00:00:00.000Z");

    const rows = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "2026-09-25T00:00:00.000Z" });
    // Strictly before the cutoff, never a notified row, across both tenants, oldest first.
    expect(rows).toEqual([
      { id: oldA.id, slug: A, class: "site_photos", performedAt: "2026-09-20T08:00:00.000Z" },
      { id: oldB.id, slug: B, class: "site_photos", performedAt: "2026-09-20T09:00:00.000Z" },
    ]);
    // Exactly the O2 fields: no payload, no action label, no grant, no tenant id, no address.
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(["class", "id", "performedAt", "slug"]);
    expect(JSON.stringify(rows)).not.toContain("@");
    expect(rows.map((r) => r.id)).not.toContain(recentB.id);
    expect(rows.map((r) => r.id)).not.toContain(atCutoff.id);

    // Read only: nothing it returned was stamped or changed.
    expect((await db.sitePhotoActions.listBySlug(A)).find((r) => r.id === oldA.id)?.notifiedAt).toBeNull();
    expect(await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "2026-09-01T00:00:00.000Z" })).toEqual([]);

    await refusal(() => db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: "soon" }), "invalid_request");
    await refusal(() => db.sitePhotoActions.listForOps({ unnotified: false as never, performedBefore: "2026-09-25T00:00:00.000Z" }), "invalid_request");
  });
}

// ------------------------------------------------ W2: every action_log class

/** One `action_log` row as a writer of its class would leave it. */
export interface ActionLogSeedRow {
  readonly id: string;
  readonly slug: string;
  readonly class: ActionLogClass;
  readonly action: string;
  readonly target: string | null;
  readonly payload: unknown;
  readonly performedAt: string;
  readonly notifiedAt: string | null;
}

export interface ActionLogOpsSetup {
  /**
   * A fresh database holding tenants `alpha-drains` and `bravo-heating`, a
   * consent grant of each row's class for its tenant, and exactly these
   * `action_log` rows. The fake seeds them; the scratch run inserts them as
   * the table owner, since no writer of a Google class exists yet.
   */
  withActionLog(rows: readonly ActionLogSeedRow[]): Promise<Db>;
}

/** Everything a payload, label or target may carry that the O6 read must never return. */
const O6_CANARY = "canary-owner@alpha.example";
const O6_FIELDS = ["class", "id", "performedAt", "slug"];

/**
 * INV-28 wave 3 condition W2, INV-2, INV-8 amendment 2026-09-27c O6: the
 * unnotified ops read lists a row of every class `action_log.class` admits,
 * and returns exactly id, slug, class and performedAt for each, never more.
 * Runs over the fake (`photos-fake.test.ts`) and scratch Postgres
 * (`photos.pg.test.ts`).
 */
export function actionLogOpsContract(setup: ActionLogOpsSetup): void {
  const CUTOFF = "2026-09-25T00:00:00.000Z";

  function rowsForEveryClass(): { late: ActionLogSeedRow[]; all: ActionLogSeedRow[] } {
    const late: ActionLogSeedRow[] = [];
    const all: ActionLogSeedRow[] = [];
    ACTION_LOG_CLASSES.forEach((cls, i) => {
      const slug = i % 2 === 0 ? A : B;
      const base = { slug, class: cls, action: `${cls}.${O6_CANARY}`, target: `target:${O6_CANARY}`, payload: { note: O6_CANARY, body: "Review text" } };
      const minute = String(10 + i).padStart(2, "0");
      const lateRow = { ...base, id: uuid(), performedAt: `2026-09-20T08:${minute}:00.000Z`, notifiedAt: null };
      late.push(lateRow);
      all.push(
        lateRow,
        // Notified: the owner was told, so it is not late.
        { ...base, id: uuid(), performedAt: `2026-09-20T07:${minute}:00.000Z`, notifiedAt: "2026-09-20T09:00:00.000Z" },
        // Recent: not late yet.
        { ...base, id: uuid(), performedAt: `2026-09-26T08:${minute}:00.000Z`, notifiedAt: null },
      );
    });
    return { late, all };
  }

  it("W2: lists an unnotified row of every class the schema admits, across tenants, oldest first", async () => {
    const { late, all } = rowsForEveryClass();
    const db = await setup.withActionLog(all);
    const rows = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: CUTOFF });
    expect(rows).toEqual(late.map((r) => ({ id: r.id, slug: r.slug, class: r.class, performedAt: r.performedAt })));
    // Every admitted class is present, each exactly once.
    expect(rows.map((r) => r.class).sort()).toEqual([...ACTION_LOG_CLASSES].sort());
    expect(new Set(rows.map((r) => r.slug))).toEqual(new Set([A, B]));
  });

  it("W2, O6: the output never carries more than id, slug, class and performedAt, for any class", async () => {
    const { all } = rowsForEveryClass();
    const db = await setup.withActionLog(all);
    const rows = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: CUTOFF });
    expect(rows).toHaveLength(ACTION_LOG_CLASSES.length);
    for (const row of rows) expect(Object.keys(row).sort()).toEqual(O6_FIELDS);
    const text = JSON.stringify(rows);
    // No payload, no action label, no target, no grant, no tenant id, no address.
    expect(text).not.toContain(O6_CANARY);
    expect(text).not.toContain("@");
    expect(text).not.toContain("Review text");
    expect(text).not.toContain("target:");
    expect(text).not.toMatch(/consent|tenantId|payload|notified/i);
  });

  it("W2: the site_photos table surface still reads and stamps its own class only, and the ops read changes nothing", async () => {
    const { late, all } = rowsForEveryClass();
    const db = await setup.withActionLog(all);
    const google = late.find((r) => r.class !== "site_photos" && r.slug === A) as ActionLogSeedRow;
    // listBySlug and markNotified are the site_photos surface, as before W2.
    expect((await db.sitePhotoActions.listBySlug(A)).every((r) => r.class === "site_photos")).toBe(true);
    await refusal(() => db.sitePhotoActions.markNotified(A, google.id, "2026-09-26T00:00:00.000Z"), "not_found");
    // Read only: a second read returns the same rows.
    const first = await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: CUTOFF });
    expect(await db.sitePhotoActions.listForOps({ unnotified: true, performedBefore: CUTOFF })).toEqual(first);
  });
}
