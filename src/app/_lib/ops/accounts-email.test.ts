import { afterEach, describe, expect, it } from "vitest";
import {
  hasEmailAccounts,
  inMemoryOpsAccounts,
  installOpsAccounts,
  OpsAccountConflictError,
  opsEmailAccounts,
  type OpsAccounts,
} from "./accounts-db";

/**
 * ADR-0029 decision 1 and 7, the reference behavior of the email methods
 * (`OpsEmailAccounts`) that the postgres adapter must match once it lands
 * (migration 0024: email unique where not null, case-folded by the one
 * normalizeEmail, never set back to null, and never without a password set
 * under the new rules).
 */

const HASH = "scrypt$16384$8$1$c2FsdA$aGFzaA";
const AT = new Date("2026-10-01T12:00:00Z");

afterEach(() => installOpsAccounts(null));

describe("in-memory email accounts (ADR-0029)", () => {
  it("creates an email operator and finds it by its normalized email", async () => {
    const a = inMemoryOpsAccounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    expect(op.email).toBe("bren@example.com");
    expect(op.passwordChangedAt).toBe(AT.toISOString());
    expect((await a.findOperatorByEmail("bren@example.com"))?.id).toBe(op.id);
    expect(await a.findOperatorByEmail("nobody@example.com")).toBeNull();
    expect(await a.getOperatorCredential(op.id)).toEqual({ email: "bren@example.com", passwordChangedAt: AT.toISOString() });
  });

  it("refuses an email that is not already normalized, as the database trigger does", async () => {
    const a = inMemoryOpsAccounts();
    await expect(
      a.createEmailOperator({ displayName: "Brendan", email: " Bren@Example.com", secretScrypt: HASH, passwordChangedAt: AT }),
    ).rejects.toBeInstanceOf(OpsAccountConflictError);
  });

  it("refuses a duplicate email and a duplicate display name", async () => {
    const a = inMemoryOpsAccounts();
    await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await expect(
      a.createEmailOperator({ displayName: "Other", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT }),
    ).rejects.toBeInstanceOf(OpsAccountConflictError);
    await expect(
      a.createEmailOperator({ displayName: "brendan", email: "b2@example.com", secretScrypt: HASH, passwordChangedAt: AT }),
    ).rejects.toBeInstanceOf(OpsAccountConflictError);
  });

  it("set-email gives an existing operator an email and a new password together", async () => {
    const a = inMemoryOpsAccounts();
    const legacy = await a.createOperator({ displayName: "Brendan", secretScrypt: HASH });
    expect(await a.getOperatorCredential(legacy.id)).toEqual({ email: null, passwordChangedAt: null });
    await a.setOperatorEmail(legacy.id, { email: "bren@example.com", secretScrypt: "scrypt$1$1$1$a$b", passwordChangedAt: AT });
    const found = await a.findOperatorByEmail("bren@example.com");
    expect(found?.id).toBe(legacy.id);
    expect(found?.secretScrypt).toBe("scrypt$1$1$1$a$b");
    // Another operator cannot take the same email.
    const other = await a.createOperator({ displayName: "Other", secretScrypt: HASH });
    await expect(a.setOperatorEmail(other.id, { email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT })).rejects.toBeInstanceOf(
      OpsAccountConflictError,
    );
    await expect(a.setOperatorEmail("missing", { email: "x@example.com", secretScrypt: HASH, passwordChangedAt: AT })).rejects.toBeInstanceOf(
      OpsAccountConflictError,
    );
  });

  it("a password change records when, and revokes the operator's sessions except the one named", async () => {
    let now = AT;
    const a = inMemoryOpsAccounts({}, { now: () => now, uuid: () => globalThis.crypto.randomUUID() });
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    const other = await a.createEmailOperator({ displayName: "Other", email: "o@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    const expiresAt = new Date(AT.getTime() + 3_600_000);
    const keep = await a.insertWriteSession({ operatorId: op.id, expiresAt });
    const drop1 = await a.insertWriteSession({ operatorId: op.id, expiresAt });
    const drop2 = await a.insertWriteSession({ operatorId: op.id, expiresAt });
    const theirs = await a.insertWriteSession({ operatorId: other.id, expiresAt });

    now = new Date(AT.getTime() + 60_000);
    await a.setOperatorPassword(op.id, { secretScrypt: "scrypt$2$2$2$c$d", passwordChangedAt: now });
    expect(await a.revokeOperatorSessions(op.id, { exceptSessionId: keep.id })).toBe(2);

    expect(await a.getLiveSession(keep.id)).not.toBeNull();
    expect(await a.getLiveSession(drop1.id)).toBeNull();
    expect(await a.getLiveSession(drop2.id)).toBeNull();
    expect(await a.getLiveSession(theirs.id)).not.toBeNull();
    expect((await a.getOperatorCredential(op.id))?.passwordChangedAt).toBe(now.toISOString());

    // With no exception, every live session of the operator goes, and a second call is a no-op.
    expect(await a.revokeOperatorSessions(op.id)).toBe(1);
    expect(await a.getLiveSession(keep.id)).toBeNull();
    expect(await a.revokeOperatorSessions(op.id)).toBe(0);
  });

  it("opsEmailAccounts is the installed backing when it carries the email methods, and null otherwise", async () => {
    const full = inMemoryOpsAccounts();
    expect(hasEmailAccounts(full)).toBe(true);
    installOpsAccounts(full);
    expect(opsEmailAccounts()).toBe(full);

    // A backing without the email methods (the postgres adapter before its
    // ADR-0029 join point lands): email sign-in is cleanly unavailable.
    const { findOperatorByEmail: _f, getOperatorCredential: _g, createEmailOperator: _c, setOperatorEmail: _s, setOperatorPassword: _p, revokeOperatorSessions: _r, ...plain } = full;
    const legacy: OpsAccounts = plain;
    expect(hasEmailAccounts(legacy)).toBe(false);
    installOpsAccounts(legacy);
    expect(opsEmailAccounts()).toBeNull();

    installOpsAccounts(null);
    expect(opsEmailAccounts()).toBeNull();
  });
});
