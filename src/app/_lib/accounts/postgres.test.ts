import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { accountIdForEmail, findAccountByEmail, findAccountById, getOrCreateAccount } from "./store";
import { createSession, destroySession, readSession } from "./session";

// The postgres backend's suite for accounts and account_sessions, against the
// in-memory fake (ADR-0017). Pinned before any store module loads; the files
// suites are store.test.ts and session.test.ts, and the scratch-Postgres run
// is accounts.pg.test.ts.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

let db: FakeDb;

beforeEach(async () => {
  db = fakeDb();
  setStoreDbForTests(db);
  await ensureTenant("acme-roofing", db);
});

describe("accounts, postgres", () => {
  it("creates one account for a new email, keyed by the deterministic acct_ id", async () => {
    const account = await getOrCreateAccount("  Owner@Example.COM ");
    expect(account.id).toBe(accountIdForEmail("owner@example.com"));
    expect(account.email).toBe("owner@example.com");
    expect(await findAccountByEmail("owner@example.com")).toEqual(account);
    expect(await findAccountById(account.id)).toEqual(account);
  });

  it("is idempotent: a second call returns the row the first one wrote", async () => {
    const first = await getOrCreateAccount("owner@example.com");
    const second = await getOrCreateAccount("OWNER@example.com");
    expect(second).toEqual(first);
    expect(db.counts().accounts).toBe(1);
  });

  it("an existing row whose id is not derived from its email is the account: no second id is inserted (issue #102)", async () => {
    const legacy = "acct_d061eef1617d2fd74f6c3333";
    expect(legacy).not.toBe(accountIdForEmail("owner@example.com"));
    await db.accounts.insert({ id: legacy, email: "owner@example.com" });

    const account = await getOrCreateAccount("  Owner@Example.COM ");
    expect(account.id).toBe(legacy);
    expect(await findAccountByEmail("owner@example.com")).toEqual(account);
    expect(db.counts().accounts).toBe(1);
  });

  it("a concurrent insert of the same email under another id: the email conflict resolves to that row", async () => {
    const legacy = "acct_d061eef1617d2fd74f6c3333";
    // The read misses, then the other writer's row lands before this insert.
    const getByEmail = db.accounts.getByEmail.bind(db.accounts);
    vi.spyOn(db.accounts, "getByEmail").mockImplementationOnce(async () => {
      await db.accounts.insert({ id: legacy, email: "owner@example.com" });
      return null;
    }).mockImplementation(getByEmail);

    const account = await getOrCreateAccount("owner@example.com");
    expect(account.id).toBe(legacy);
    expect(db.counts().accounts).toBe(1);
  });

  it("returns null for an unknown email or id", async () => {
    expect(await findAccountByEmail("nobody@example.com")).toBeNull();
    expect(await findAccountById("acct_000000000000000000000000")).toBeNull();
  });
});

describe("account sessions, postgres", () => {
  async function account() {
    return getOrCreateAccount("owner@example.com");
  }

  it("creates and reads back a session", async () => {
    const a = await account();
    const session = await createSession({ accountId: a.id, email: a.email, slug: "acme-roofing" });
    expect(await readSession(session.id)).toEqual(session);
  });

  it("reads null for an unknown id and for a tampered cookie value", async () => {
    expect(await readSession("5b0f7c8e-0000-4000-8000-000000000000")).toBeNull();
    expect(await readSession("not-a-uuid'; drop table account_sessions; --")).toBeNull();
  });

  it("an expired session reads as null, and the next sign-in sweeps it", async () => {
    const a = await account();
    const expired = await createSession({ accountId: a.id, email: a.email, slug: "acme-roofing" }, { ttlSeconds: -1 });
    expect(await readSession(expired.id)).toBeNull();
    expect(db.counts().sessions).toBe(1);

    const live = await createSession({ accountId: a.id, email: a.email, slug: "acme-roofing" });
    expect(db.counts().sessions).toBe(1);
    expect(await readSession(live.id)).not.toBeNull();
  });

  it("sign out: destroySession makes the session read as null at once", async () => {
    const a = await account();
    const session = await createSession({ accountId: a.id, email: a.email, slug: "acme-roofing" });
    await destroySession(session.id);
    expect(await readSession(session.id)).toBeNull();
  });

  it("refuses a session for a tenant that does not exist", async () => {
    const a = await account();
    await expect(createSession({ accountId: a.id, email: a.email, slug: "no-such-tenant" })).rejects.toThrow();
  });
});
