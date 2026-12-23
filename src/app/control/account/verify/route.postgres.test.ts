import { NextRequest } from "next/server";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";

/**
 * Issue #102: the verify route on the postgres backend, against the in-memory
 * fake. An `accounts` row whose id is not `accountIdForEmail(email)` (a legacy
 * or manual claim) used to make `getOrCreateAccount` insert a second id for
 * the same email, which `accounts_email_idx` refused with 23505: an uncaught
 * 500 after the link's use was already recorded. Pinned before any store
 * loads; the files backend's suite is route.test.ts.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});

const { setStoreDbForTests } = await import("@/app/_lib/data-backend");
const { ensureTenant } = await import("@/app/_lib/testing/store-backend");
const { GET } = await import("./route");
const { mintMagicLinkToken } = await import("@/app/_lib/accounts/magic-link");
const { ACCOUNT_SESSION_COOKIE } = await import("@/app/_lib/accounts/session");
const { accountIdForEmail } = await import("@/app/_lib/accounts/store");
const { loadSubscription, saveSubscription } = await import("@/app/_lib/billing/store");

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
  delete process.env.ACCOUNT_MAGIC_LINK_SECRET;
});

const SLUG = "brendan-test-roofing";
const EMAIL = "owner@example.com";
const LEGACY_ID = "acct_d061eef1617d2fd74f6c3333";
let db: FakeDb;

beforeEach(async () => {
  process.env.ACCOUNT_MAGIC_LINK_SECRET = "v".repeat(40);
  db = fakeDb();
  setStoreDbForTests(db);
  await ensureTenant(SLUG, db);
  await db.accounts.insert({ id: LEGACY_ID, email: EMAIL });
});

function visit(token: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost:3000/account/verify?token=${encodeURIComponent(token)}`));
}

function outcome(res: Response): { location: string; setsSession: boolean } {
  const cookie = res.headers.get("set-cookie") ?? "";
  return { location: res.headers.get("location") ?? "", setsSession: cookie.includes(`${ACCOUNT_SESSION_COOKIE}=`) };
}

describe("GET /account/verify, postgres: an account whose id is not derived from its email (issue #102)", () => {
  it("the precondition holds: the legacy id differs from the derived one", () => {
    expect(accountIdForEmail(EMAIL)).not.toBe(LEGACY_ID);
  });

  it("an owned tenant: the owner signs in on the existing account, and no second account is written", async () => {
    const record = await loadSubscription(SLUG);
    await saveSubscription({ ...record, state: "claimed", ownerEmail: EMAIL, accountId: LEGACY_ID, claimedAt: new Date().toISOString() }, undefined, record);

    const res = outcome(await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env })));
    expect(res.location).toBe("http://localhost:3000/account");
    expect(res.setsSession).toBe(true);
    expect(db.counts().accounts).toBe(1);
    expect(db.counts().sessions).toBe(1);
    expect((await loadSubscription(SLUG)).accountId).toBe(LEGACY_ID);
  });

  it("an unowned tenant: the claim points at the existing account", async () => {
    const res = outcome(await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env })));
    expect(res.setsSession).toBe(true);
    expect(db.counts().accounts).toBe(1);
    const record = await loadSubscription(SLUG);
    expect(record.ownerEmail).toBe(EMAIL);
    expect(record.accountId).toBe(LEGACY_ID);
  });

  it("a store failure while resolving the account redirects with a reason and leaves the link usable", async () => {
    const token = await mintMagicLinkToken(EMAIL, SLUG, { env: process.env });
    const getByEmail = vi.spyOn(db.accounts, "getByEmail").mockRejectedValueOnce(new Error("store down"));

    const failed = outcome(await visit(token));
    expect(failed.location).toBe("http://localhost:3000/account?error=sign_in_failed_unclaimed");
    expect(failed.setsSession).toBe(false);
    expect(db.counts().magicLinkUses).toBe(0);

    getByEmail.mockRestore();
    expect(outcome(await visit(token)).setsSession).toBe(true);
  });

  it("issue #898: the owner on record is pointed at the email box when signing in fails", async () => {
    const record = await loadSubscription(SLUG);
    await saveSubscription({ ...record, state: "claimed", ownerEmail: EMAIL, accountId: LEGACY_ID, claimedAt: new Date().toISOString() }, undefined, record);
    const getByEmail = vi.spyOn(db.accounts, "getByEmail").mockRejectedValueOnce(new Error("store down"));
    const failed = outcome(await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env })));
    expect(failed.location).toBe("http://localhost:3000/account?error=sign_in_failed");
    getByEmail.mockRestore();
  });

  it("a store failure after the link's use is recorded redirects with a reason, not a 500", async () => {
    vi.spyOn(db.sessions, "insert").mockRejectedValueOnce(new Error("store down"));
    const res = outcome(await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env })));
    expect(res.location).toBe("http://localhost:3000/account?error=sign_in_failed_used");
    expect(res.setsSession).toBe(false);
  });
});

describe("GET /account/verify, postgres: a store failure before the session is made (issue #610)", () => {
  it("the subscription read failing redirects with a reason, not a 500", async () => {
    vi.spyOn(db.subscriptions, "getVersioned").mockRejectedValueOnce(new Error("store down"));
    const res = await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env }));
    expect(res.status).toBe(303);
    expect(outcome(res)).toEqual({ location: "http://localhost:3000/account?error=sign_in_failed_unclaimed", setsSession: false });
  });

  it("recording the link's use failing redirects with a reason, not a 500, and signs nobody in", async () => {
    vi.spyOn(db.magicLinkUses, "consume").mockRejectedValueOnce(new Error("store down"));
    const res = await visit(await mintMagicLinkToken(EMAIL, SLUG, { env: process.env }));
    expect(res.status).toBe(303);
    expect(outcome(res)).toEqual({ location: "http://localhost:3000/account?error=sign_in_failed_unclaimed", setsSession: false });
    expect(db.counts().sessions).toBe(0);
  });
});
