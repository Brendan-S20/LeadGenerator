/**
 * One behavioural contract for the six `OpsEmailAccounts` methods (ADR-0029
 * Deploy A, migration 0024), run over the app's in-memory reference
 * (`ops-email-memory.test.ts`) and over the real `postgresOpsAccounts` on
 * scratch Postgres with 0024 applied (`ops-email.pg.test.ts`). The cases are
 * src/app/_lib/ops/accounts-email.test.ts's spec, plus the edges a database
 * makes visible. Test support only: nothing in the app imports this file.
 *
 * A refusal is read through `refused`: the reference throws
 * `OpsAccountConflictError`; the raw adapter throws a `DbError` of kind
 * `conflict` or `not_found`, which is exactly what the app's
 * `postgresOpsAccountsBacking` wrapper maps to that error.
 */

import { expect, it } from "vitest";
import type { OpsAccounts, OpsEmailAccounts } from "@/app/_lib/ops/accounts-db";

export interface OpsEmailContractSetup {
  /** A fresh, empty backing for one case. */
  accounts(): OpsAccounts & OpsEmailAccounts;
  /** Whether an error is the reference's refusal (duplicate, not normalized, unknown id). */
  refused(error: unknown): boolean;
}

const HASH = "scrypt$16384$8$1$c2FsdA$aGFzaA";
const HASH_2 = "scrypt$16384$8$1$c2FsdA$bmV3";
const AT = new Date("2026-10-01T12:00:00.000Z");
const LATER = new Date("2026-10-01T12:01:00.000Z");
const ABSENT = "00000000-0000-4000-8000-0000000000aa";
const HOUR = 3_600_000;

export function opsEmailContract(setup: OpsEmailContractSetup): void {
  async function refusal(run: () => Promise<unknown>): Promise<void> {
    const error = await run().then(
      () => null,
      (e: unknown) => e,
    );
    expect(error, "expected a refusal").not.toBeNull();
    expect(setup.refused(error)).toBe(true);
  }

  const future = () => new Date(Date.now() + HOUR);

  it("creates an email operator and finds it by its normalized email; credential reads back", async () => {
    const a = setup.accounts();
    const op = await a.createEmailOperator({ displayName: " Brendan ", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    expect(op).toMatchObject({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT.toISOString(), disabledAt: null });
    expect((await a.findOperatorByEmail("bren@example.com"))?.id).toBe(op.id);
    expect(await a.findOperatorByEmail("nobody@example.com")).toBeNull();
    expect(await a.getOperatorCredential(op.id)).toEqual({ email: "bren@example.com", passwordChangedAt: AT.toISOString() });
    // The 0014 surface sees the same operator.
    expect((await a.getOperator(op.id))?.displayName).toBe("Brendan");
    expect((await a.findOperatorByDisplayName("brendan"))?.id).toBe(op.id);
  });

  it("the lookup is exact: an email that is not normalized matches nothing", async () => {
    const a = setup.accounts();
    await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    expect(await a.findOperatorByEmail("Bren@Example.com")).toBeNull();
    expect(await a.findOperatorByEmail(" bren@example.com")).toBeNull();
    expect(await a.findOperatorByEmail("")).toBeNull();
  });

  it("refuses an email that is not normalized, on create and on set-email, and writes nothing", async () => {
    const a = setup.accounts();
    await refusal(() => a.createEmailOperator({ displayName: "Brendan", email: " Bren@Example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    await refusal(() => a.createEmailOperator({ displayName: "Brendan", email: "Bren@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    await refusal(() => a.createEmailOperator({ displayName: "Brendan", email: "", secretScrypt: HASH, passwordChangedAt: AT }));
    expect(await a.listOperators()).toEqual([]);
    const legacy = await a.createOperator({ displayName: "Legacy", secretScrypt: HASH });
    await refusal(() => a.setOperatorEmail(legacy.id, { email: "Legacy@example.com", secretScrypt: HASH_2, passwordChangedAt: AT }));
    expect(await a.getOperatorCredential(legacy.id)).toEqual({ email: null, passwordChangedAt: null });
    expect((await a.getOperator(legacy.id))?.secretScrypt).toBe(HASH);
  });

  it("refuses a duplicate email and a duplicate display name (case-folded)", async () => {
    const a = setup.accounts();
    await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await refusal(() => a.createEmailOperator({ displayName: "Other", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    await refusal(() => a.createEmailOperator({ displayName: "brendan", email: "b2@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    expect((await a.listOperators()).map((o) => o.displayName)).toEqual(["Brendan"]);
  });

  it("set-email gives an existing operator an email and a new password together; another operator cannot take it", async () => {
    const a = setup.accounts();
    const legacy = await a.createOperator({ displayName: "Brendan", secretScrypt: HASH });
    expect(await a.getOperatorCredential(legacy.id)).toEqual({ email: null, passwordChangedAt: null });
    await a.setOperatorEmail(legacy.id, { email: "bren@example.com", secretScrypt: HASH_2, passwordChangedAt: AT });
    const found = await a.findOperatorByEmail("bren@example.com");
    expect(found).toMatchObject({ id: legacy.id, secretScrypt: HASH_2, email: "bren@example.com", passwordChangedAt: AT.toISOString() });

    const other = await a.createOperator({ displayName: "Other", secretScrypt: HASH });
    await refusal(() => a.setOperatorEmail(other.id, { email: "bren@example.com", secretScrypt: HASH_2, passwordChangedAt: AT }));
    expect(await a.getOperatorCredential(other.id)).toEqual({ email: null, passwordChangedAt: null });
    expect((await a.getOperator(other.id))?.secretScrypt).toBe(HASH);
  });

  it("an operator may change to another address, or set its own address again", async () => {
    const a = setup.accounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await a.setOperatorEmail(op.id, { email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await a.setOperatorEmail(op.id, { email: "b@north.example", secretScrypt: HASH_2, passwordChangedAt: LATER });
    expect(await a.findOperatorByEmail("bren@example.com")).toBeNull();
    expect((await a.findOperatorByEmail("b@north.example"))?.id).toBe(op.id);
    expect(await a.getOperatorCredential(op.id)).toEqual({ email: "b@north.example", passwordChangedAt: LATER.toISOString() });
  });

  it("a disabled operator is still found by email (the caller refuses it)", async () => {
    const a = setup.accounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await a.disableOperator(op.id);
    expect((await a.findOperatorByEmail("bren@example.com"))?.disabledAt).not.toBeNull();
  });

  it("an unknown or malformed id: credential is null, set-email and set-password are refused", async () => {
    const a = setup.accounts();
    for (const id of [ABSENT, "missing"]) {
      expect(await a.getOperatorCredential(id)).toBeNull();
      await refusal(() => a.setOperatorEmail(id, { email: "x@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
      await refusal(() => a.setOperatorPassword(id, { secretScrypt: HASH, passwordChangedAt: AT }));
    }
    expect(await a.findOperatorByEmail("x@example.com")).toBeNull();
  });

  it("a password change records when, and leaves the email alone", async () => {
    const a = setup.accounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    await a.setOperatorPassword(op.id, { secretScrypt: HASH_2, passwordChangedAt: LATER });
    expect(await a.getOperatorCredential(op.id)).toEqual({ email: "bren@example.com", passwordChangedAt: LATER.toISOString() });
    expect((await a.findOperatorByEmail("bren@example.com"))?.secretScrypt).toBe(HASH_2);
  });

  it("revokes the operator's unrevoked sessions except the one named, counts them, and is idempotent", async () => {
    const a = setup.accounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    const other = await a.createEmailOperator({ displayName: "Other", email: "o@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    const keep = await a.insertWriteSession({ operatorId: op.id, expiresAt: future() });
    const drop1 = await a.insertWriteSession({ operatorId: op.id, expiresAt: future() });
    const drop2 = await a.insertWriteSession({ operatorId: op.id, expiresAt: future() });
    const already = await a.insertWriteSession({ operatorId: op.id, expiresAt: future() });
    await a.revokeSession(already.id);
    const theirs = await a.insertWriteSession({ operatorId: other.id, expiresAt: future() });

    expect(await a.revokeOperatorSessions(op.id, { exceptSessionId: keep.id })).toBe(2);
    expect(await a.getLiveSession(keep.id)).not.toBeNull();
    expect(await a.getLiveSession(drop1.id)).toBeNull();
    expect(await a.getLiveSession(drop2.id)).toBeNull();
    expect(await a.getLiveSession(theirs.id)).not.toBeNull();

    expect(await a.revokeOperatorSessions(op.id)).toBe(1);
    expect(await a.getLiveSession(keep.id)).toBeNull();
    expect(await a.revokeOperatorSessions(op.id)).toBe(0);
    expect(await a.getLiveSession(theirs.id)).not.toBeNull();
  });

  it("revoking for an unknown or malformed operator is 0; an exception id that names nothing excepts nothing", async () => {
    const a = setup.accounts();
    expect(await a.revokeOperatorSessions(ABSENT)).toBe(0);
    expect(await a.revokeOperatorSessions("missing")).toBe(0);
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    const s = await a.insertWriteSession({ operatorId: op.id, expiresAt: future() });
    expect(await a.revokeOperatorSessions(op.id, { exceptSessionId: "not-a-session", at: LATER })).toBe(1);
    expect(await a.getLiveSession(s.id)).toBeNull();
  });
}
