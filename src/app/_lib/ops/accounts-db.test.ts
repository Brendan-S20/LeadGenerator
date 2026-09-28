import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import {
  inMemoryOpsAccounts,
  installOpsAccounts,
  opsAccounts,
  OpsAccountConflictError,
  OpsAccountUnavailableError,
  writeOpsAudit,
} from "./accounts-db";
import { hashOperatorSecret } from "./gate";

// Pinned to files for the whole file: the selector below resolves the backend
// per call, and a shell with DATA_BACKEND=postgres would otherwise build the
// real postgres backing, which these files-mode cases do not describe.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

afterEach(() => installOpsAccounts(null));

describe("the injectable selector", () => {
  it("is unavailable by default (files mode, or postgres before the join point is wired)", () => {
    expect(opsAccounts()).toBeNull();
  });

  it("returns the installed backing, and null again after clearing", () => {
    const accounts = inMemoryOpsAccounts();
    installOpsAccounts(accounts);
    expect(opsAccounts()).toBe(accounts);
    installOpsAccounts(null);
    expect(opsAccounts()).toBeNull();
  });
});

describe("writeOpsAudit", () => {
  it("appends through the installed backing", async () => {
    const accounts = inMemoryOpsAccounts();
    const op = await accounts.createOperator({ displayName: "Bren", secretScrypt: hashOperatorSecret("river maple 9 here") });
    installOpsAccounts(accounts);
    await expect(writeOpsAudit({ operatorId: op.id, action: "stock.approve", target: "acme" })).resolves.toBeUndefined();
  });

  it("throws when there is no backing rather than silently dropping the record", async () => {
    await expect(writeOpsAudit({ operatorId: "x", action: "stock.approve" })).rejects.toBeInstanceOf(
      OpsAccountUnavailableError,
    );
  });
});

describe("inMemoryOpsAccounts: operators", () => {
  it("creates, looks up case-folded, rotates the secret and disables", async () => {
    const accounts = inMemoryOpsAccounts();
    const secret = hashOperatorSecret("first passphrase here now");
    const op = await accounts.createOperator({ displayName: "Bren North", secretScrypt: secret });
    expect(op.disabledAt).toBeNull();

    expect((await accounts.findOperatorByDisplayName("bren north"))?.id).toBe(op.id);
    expect((await accounts.findOperatorByDisplayName("  BREN NORTH  "))?.id).toBe(op.id);
    expect(await accounts.findOperatorByDisplayName("someone else")).toBeNull();

    const rotated = hashOperatorSecret("second passphrase here now");
    await accounts.setOperatorSecret(op.id, rotated);
    expect((await accounts.getOperator(op.id))?.secretScrypt).toBe(rotated);

    await accounts.disableOperator(op.id);
    expect((await accounts.getOperator(op.id))?.disabledAt).not.toBeNull();
    // Idempotent.
    await expect(accounts.disableOperator(op.id)).resolves.toBeUndefined();
  });

  it("refuses a duplicate display name, case-insensitively", async () => {
    const accounts = inMemoryOpsAccounts();
    await accounts.createOperator({ displayName: "Bren", secretScrypt: hashOperatorSecret("aaaaaaaaaaaaaaaaaaaa") });
    await expect(
      accounts.createOperator({ displayName: "bren", secretScrypt: hashOperatorSecret("bbbbbbbbbbbbbbbbbbbb") }),
    ).rejects.toBeInstanceOf(OpsAccountConflictError);
  });
});

describe("inMemoryOpsAccounts: sessions", () => {
  async function withOperator() {
    const accounts = inMemoryOpsAccounts();
    const op = await accounts.createOperator({ displayName: "Bren", secretScrypt: hashOperatorSecret("river maple 9 here") });
    return { accounts, op };
  }

  it("resolves a live write session to its session and operator", async () => {
    const { accounts, op } = await withOperator();
    const session = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    const resolved = await accounts.getLiveSession(session.id);
    expect(resolved?.session.id).toBe(session.id);
    expect(resolved?.operator.id).toBe(op.id);
  });

  it("a revoked session fails closed", async () => {
    const { accounts, op } = await withOperator();
    const session = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    await accounts.revokeSession(session.id);
    expect(await accounts.getLiveSession(session.id)).toBeNull();
    // Idempotent, and an unknown id is a no-op.
    await expect(accounts.revokeSession(session.id)).resolves.toBeUndefined();
    await expect(accounts.revokeSession("no-such-id")).resolves.toBeUndefined();
  });

  it("an expired session and a session of a disabled operator both fail closed", async () => {
    const { accounts, op } = await withOperator();
    const expired = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() - 1) });
    expect(await accounts.getLiveSession(expired.id)).toBeNull();

    const live = await accounts.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3600_000) });
    expect(await accounts.getLiveSession(live.id)).not.toBeNull();
    await accounts.disableOperator(op.id);
    expect(await accounts.getLiveSession(live.id)).toBeNull();
  });

  it("an unknown session id resolves to null", async () => {
    const { accounts } = await withOperator();
    expect(await accounts.getLiveSession("no-such-id")).toBeNull();
  });
});
