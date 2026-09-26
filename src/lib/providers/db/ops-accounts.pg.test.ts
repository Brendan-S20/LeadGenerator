/**
 * The real `postgresOpsAccounts` against migration 0014 on scratch Postgres,
 * through PostgREST 12, the way the live project will serve it. ADR-0022
 * decision 3, INV-28 clause 5 (write capability is a property of the
 * ops_sessions row, never a cookie claim).
 *
 * This is the adapter's own suite: every method's request shape answered by the
 * real schema, grants and the append-only trigger. The in-memory reference's
 * behavior (src/app/_lib/ops/accounts-db.test.ts) is what this must match.
 * Skips loudly without a cluster (see src/app/_lib/testing/scratch-postgres.ts).
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { hashOperatorSecret } from "@/app/_lib/ops/gate";
import type { OpsAccounts } from "@/app/_lib/ops/accounts-db";
import { DbError } from "./errors";
import { postgresOpsAccounts } from "./ops-accounts-postgres";
import { silentDbLogger } from "./log";

const config = requireScratchOrAnnounceSkip("providers/db/ops-accounts.pg.test.ts");

const SECRET_A = hashOperatorSecret("river maple nine sharp");
const HOUR = 3600_000;

async function dbError(run: () => Promise<unknown>, kind: DbError["kind"]): Promise<DbError> {
  const error = await run().then(
    () => null,
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(DbError);
  expect((error as DbError).kind).toBe(kind);
  return error as DbError;
}

describe.skipIf(!config)("postgresOpsAccounts on scratch Postgres with 0014", () => {
  const stack = useScratchStack(config);

  const accounts = (): OpsAccounts => postgresOpsAccounts({ env: stack().restEnv, logger: silentDbLogger, maxAttempts: 1 });

  it("creates an operator, looks it up case-folded, and refuses a duplicate name", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: SECRET_A });
    expect(op).toMatchObject({ displayName: "Bren North", secretScrypt: SECRET_A, disabledAt: null });

    // Sign-in lookup: the case-folded read the unique lower(display_name) index backs.
    expect((await a.findOperatorByDisplayName("  bren north  "))?.id).toBe(op.id);
    expect(await a.findOperatorByDisplayName("someone else")).toBeNull();
    expect((await a.getOperator(op.id))?.secretScrypt).toBe(SECRET_A);

    // The unique index raises 23505, which the adapter maps to `conflict`.
    const conflict = await dbError(() => a.createOperator({ displayName: "bren north", secretScrypt: SECRET_A }), "conflict");
    expect(conflict.constraint).toBe("ops_operators_display_name_key");
    expect(await stack().sql("select count(*)::int as n from ops_operators")).toEqual([{ n: 1 }]);
  });

  it("rotates the secret and disables idempotently; a missing operator is not_found", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: SECRET_A });
    const rotated = hashOperatorSecret("second passphrase here now");
    await a.setOperatorSecret(op.id, rotated);
    expect((await a.getOperator(op.id))?.secretScrypt).toBe(rotated);

    await a.disableOperator(op.id);
    expect((await a.getOperator(op.id))?.disabledAt).not.toBeNull();
    await expect(a.disableOperator(op.id)).resolves.toBeUndefined();

    const absent = "00000000-0000-0000-0000-0000000000aa";
    await dbError(() => a.setOperatorSecret(absent, rotated), "not_found");
    await dbError(() => a.disableOperator(absent), "not_found");
  });

  it("mints a write session, resolves it live, and fails closed when revoked", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: SECRET_A });
    const session = await a.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + HOUR) });

    const resolved = await a.getLiveSession(session.id);
    expect(resolved?.session.id).toBe(session.id);
    expect(resolved?.operator.id).toBe(op.id);

    await a.revokeSession(session.id);
    expect(await a.getLiveSession(session.id)).toBeNull();
    // Idempotent, and an unknown or malformed id is a no-op.
    await expect(a.revokeSession(session.id)).resolves.toBeUndefined();
    await expect(a.revokeSession("11111111-0000-0000-0000-0000000000bb")).resolves.toBeUndefined();
    await expect(a.revokeSession("not-a-uuid")).resolves.toBeUndefined();
    expect(await a.getLiveSession("11111111-0000-0000-0000-0000000000bb")).toBeNull();
    expect(await a.getLiveSession("not-a-uuid")).toBeNull();
  });

  it("fails closed for an expired session and for a session of a disabled operator (clause 5)", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: SECRET_A });

    const expired = await a.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() - 1) });
    expect(await a.getLiveSession(expired.id)).toBeNull();

    const live = await a.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + HOUR) });
    expect(await a.getLiveSession(live.id)).not.toBeNull();
    await a.disableOperator(op.id);
    expect(await a.getLiveSession(live.id)).toBeNull();

    // A session for an operator that does not exist cannot be minted.
    await dbError(() => a.insertWriteSession({ operatorId: "00000000-0000-0000-0000-0000000000aa", expiresAt: new Date(Date.now() + HOUR) }), "not_found");
  });

  it("appends to ops_audit, and the append-only trigger refuses update and delete", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: SECRET_A });
    await a.appendAudit({ operatorId: op.id, action: "stock.approve", target: "acme-drains", detail: { note: "no pii here" } });
    await a.appendAudit({ operatorId: op.id, action: "photos.withdraw" });
    expect(await stack().sql("select count(*)::int as n from ops_audit")).toEqual([{ n: 2 }]);

    // The forbid_mutation trigger (0001) refuses any change; a delete too.
    await expect(stack().sql("update ops_audit set action = 'tampered'")).rejects.toThrow();
    await expect(stack().sql("delete from ops_audit")).rejects.toThrow();
    expect(await stack().sql("select count(*)::int as n from ops_audit")).toEqual([{ n: 2 }]);
  });
});
