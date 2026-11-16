import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The write-session half of the enforcement point (ADR-0022 decision 3): a
 * named operator's session is a signed pointer at an ops_sessions row, so
 * per-session revocation, expiry-at-source and operator disablement are enforced
 * by reading the row. A read (shared passphrase) session never carries write.
 * These are gate tests and do not get skipped.
 */

const shared = vi.hoisted(() => ({ cookie: undefined as string | undefined, notFoundCalls: 0 }));

vi.mock("next/headers", () => ({
  cookies: () =>
    Promise.resolve({
      get: (name: string) =>
        name === "nl_ops_session" && shared.cookie !== undefined ? { name, value: shared.cookie } : undefined,
    }),
  // Issue #195: no page-GET mark from the middleware, so a refusal is the
  // 404 these tests assert (the sign-in screen is require-operator.test.ts).
  headers: () => Promise.resolve(new Headers()),
}));

vi.mock("next/navigation", () => ({
  notFound: () => {
    shared.notFoundCalls += 1;
    throw new Error("NEXT_NOT_FOUND");
  },
}));

import { requireOperator, requireWriteOperator } from "./require-operator";
import { installOpsAccounts, inMemoryOpsAccounts, type OpsAccounts } from "./accounts-db";
import { hashOperatorSecret, mintOperatorSession, mintWriteSession, OPS_SESSION_MAX_AGE_SECONDS } from "./gate";

const TOKEN = "o".repeat(32);
const SECRET = "s".repeat(40);
const savedToken = process.env.OPS_TOKEN;
const savedSecret = process.env.OPS_SESSION_SIGNING_SECRET;

let accounts: OpsAccounts;
let operatorId: string;

async function mintLiveWriteCookie(expiresAt = new Date(Date.now() + OPS_SESSION_MAX_AGE_SECONDS * 1000)): Promise<string> {
  const session = await accounts.insertWriteSession({ operatorId, expiresAt });
  const minted = mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) });
  if (minted === null) throw new Error("expected a write cookie");
  return minted.value;
}

beforeEach(async () => {
  shared.cookie = undefined;
  shared.notFoundCalls = 0;
  process.env.OPS_TOKEN = TOKEN;
  process.env.OPS_SESSION_SIGNING_SECRET = SECRET;
  accounts = inMemoryOpsAccounts();
  const op = await accounts.createOperator({ displayName: "Bren", secretScrypt: hashOperatorSecret("river maple nine here") });
  operatorId = op.id;
  installOpsAccounts(accounts);
});

afterEach(() => {
  installOpsAccounts(null);
  if (savedToken === undefined) delete process.env.OPS_TOKEN;
  else process.env.OPS_TOKEN = savedToken;
  if (savedSecret === undefined) delete process.env.OPS_SESSION_SIGNING_SECRET;
  else process.env.OPS_SESSION_SIGNING_SECRET = savedSecret;
});

describe("requireOperator with a write session", () => {
  it("admits a live write session", async () => {
    shared.cookie = await mintLiveWriteCookie();
    await expect(requireOperator()).resolves.toBeUndefined();
    expect(shared.notFoundCalls).toBe(0);
  });

  it("404s a revoked session, even though its cookie signature is still valid", async () => {
    const session = await accounts.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + 3600_000) });
    const minted = mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) });
    shared.cookie = (minted as { value: string }).value;
    await accounts.revokeSession(session.id);
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
    expect(shared.notFoundCalls).toBe(1);
  });

  it("404s when the accounts backing is unavailable (fail closed)", async () => {
    shared.cookie = await mintLiveWriteCookie();
    installOpsAccounts(null);
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s a write cookie whose row does not exist", async () => {
    shared.cookie = (mintWriteSession({
      sessionId: "22222222-2222-4222-8222-222222222222",
      expiresAt: new Date(Date.now() + 3600_000),
    }) as { value: string }).value;
    await expect(requireOperator()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});

describe("requireWriteOperator", () => {
  it("returns the acting operator for a live write session", async () => {
    shared.cookie = await mintLiveWriteCookie();
    const resolved = await requireWriteOperator();
    expect(resolved.operator.id).toBe(operatorId);
    expect(resolved.operator.displayName).toBe("Bren");
  });

  it("404s a read (shared passphrase) session: the shared passphrase can never write", async () => {
    const read = mintOperatorSession({ env: { OPS_TOKEN: TOKEN } });
    shared.cookie = (read as { value: string }).value;
    // The read session is a valid session (requireOperator admits it)...
    await expect(requireOperator()).resolves.toBeUndefined();
    // ...but it is not write-capable.
    await expect(requireWriteOperator()).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("404s a revoked session", async () => {
    const session = await accounts.insertWriteSession({ operatorId, expiresAt: new Date(Date.now() + 3600_000) });
    shared.cookie = (mintWriteSession({ sessionId: session.id, expiresAt: new Date(session.expiresAt) }) as {
      value: string;
    }).value;
    await accounts.revokeSession(session.id);
    await expect(requireWriteOperator()).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
