import { afterAll, describe, expect, it, vi } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { accountIdForEmail, findAccountByEmail, getOrCreateAccount } from "./store";
import { createSession, destroySession, readSession } from "./session";

// Scratch Postgres: accounts and account_sessions (0003) through the real
// adapter. See src/app/_lib/testing/scratch-postgres.ts. Skips loudly without
// a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

const config = requireScratchOrAnnounceSkip("accounts/accounts.pg.test.ts");

describe.skipIf(!config)("scratch Postgres: accounts and account_sessions (0003)", () => {
  const stack = useScratchStack(config);

  it("keeps the deterministic acct_ id as the primary key, idempotently", async () => {
    const first = await getOrCreateAccount("  Owner@Example.COM ");
    const second = await getOrCreateAccount("owner@example.com");
    expect(second).toEqual(first);
    expect(first.id).toBe(accountIdForEmail("owner@example.com"));
    expect(await findAccountByEmail("OWNER@example.com")).toEqual(first);
    expect(await stack().sql(`select id, email from accounts`)).toEqual([{ id: first.id, email: "owner@example.com" }]);
  });

  it("sessions: create, read, sign out by expiry, and the sweep is the one delete", async () => {
    await ensureTenant("acme-roofing", stack().db);
    const account = await getOrCreateAccount("owner@example.com");
    const expired = await createSession({ accountId: account.id, email: account.email, slug: "acme-roofing" }, { ttlSeconds: -60 });
    expect(await readSession(expired.id)).toBeNull();

    const live = await createSession({ accountId: account.id, email: account.email, slug: "acme-roofing" });
    expect(await readSession(live.id)).toEqual(live);
    // The expired row was swept when the live one was created.
    expect(await stack().sql(`select id from account_sessions`)).toEqual([{ id: live.id }]);

    await destroySession(live.id);
    expect(await readSession(live.id)).toBeNull();
    // Sign-out is an update, not a delete: the row stays until the next sweep.
    expect(await stack().sql(`select id from account_sessions`)).toEqual([{ id: live.id }]);
  });

  it("a tampered cookie value reads as signed out, not as a database error", async () => {
    expect(await readSession("x' or '1'='1")).toBeNull();
    expect(await readSession("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("refuses a session whose tenant or account does not exist (foreign keys)", async () => {
    const account = await getOrCreateAccount("owner@example.com");
    await expect(createSession({ accountId: account.id, email: account.email, slug: "no-such-tenant" })).rejects.toThrow();
    await ensureTenant("acme-roofing", stack().db);
    await expect(
      createSession({ accountId: "acct_000000000000000000000000", email: account.email, slug: "acme-roofing" }),
    ).rejects.toThrow();
  });
});
