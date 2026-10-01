/**
 * The real `postgresOpsAccounts` email methods (ADR-0029 Deploy A) against
 * migration 0024 on scratch Postgres, through PostgREST 12. The shared
 * contract (`ops-email-contract.ts`) runs here and over the in-memory
 * reference in `ops-email-memory.test.ts`.
 *
 * The second block is the deploy-order proof: on a database where 0024 has
 * been reversed by its own stated steps, every 0014 method still works (none
 * of them names 0024's columns), and the six email methods are the only ones
 * that fail. Skips loudly without a cluster.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import type { OpsAccounts, OpsEmailAccounts } from "@/app/_lib/ops/accounts-db";
import { DbError, isDbError } from "./errors";
import { silentDbLogger } from "./log";
import { opsEmailContract } from "./ops-email-contract";
import { postgresLifecycleLedger, postgresOpsAccounts } from "./ops-accounts-postgres";

const config = requireScratchOrAnnounceSkip("providers/db/ops-email.pg.test.ts");

const HASH = "scrypt$16384$8$1$c2FsdA$aGFzaA";
const AT = new Date("2026-10-01T12:00:00.000Z");

describe.skipIf(!config)("postgresOpsAccounts email methods on scratch Postgres with 0024", () => {
  const stack = useScratchStack(config);
  const accounts = (): OpsAccounts & OpsEmailAccounts => postgresOpsAccounts({ env: stack().restEnv, logger: silentDbLogger, maxAttempts: 1 });

  opsEmailContract({
    accounts,
    // Exactly what the app's postgresOpsAccountsBacking maps to OpsAccountConflictError.
    refused: (error) => isDbError(error) && (error.kind === "conflict" || error.kind === "not_found"),
  });

  it("stores the email normalized and the time, and 0024's trigger still refuses what the adapter would never send", async () => {
    const a = accounts();
    const op = await a.createEmailOperator({ displayName: "Brendan", email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT });
    expect(await stack().sql(`select email, password_changed_at = '${AT.toISOString()}'::timestamptz as same from ops_operators where id = '${op.id}'`)).toEqual([
      { email: "bren@example.com", same: true },
    ]);
    // The backstop the adapter's pre-checks mirror: no email back to null, no uppercase.
    await expect(stack().sqlAs("service_role", `update ops_operators set email = null where id = '${op.id}';`)).rejects.toThrow(/cannot be set back to null/);
    await expect(stack().sqlAs("service_role", `update ops_operators set email = 'Bren@example.com' where id = '${op.id}';`)).rejects.toThrow(/must be normalized/);
  });
});

describe.skipIf(!config)("before 0024 is live: every 0014 method works, only the email methods fail", () => {
  const stack = useScratchStack(config);
  const accounts = (): OpsAccounts & OpsEmailAccounts => postgresOpsAccounts({ env: stack().restEnv, logger: silentDbLogger, maxAttempts: 1 });

  beforeAll(async () => {
    // 0024's own reverse steps, then PostgREST's schema reload.
    await stack().sqlAs(
      "postgres",
      `drop trigger if exists ops_operators_email_guard on ops_operators;
       drop function if exists ops_operators_email_guard();
       drop index if exists ops_operators_email_key;
       alter table ops_operators drop column if exists password_changed_at;
       alter table ops_operators drop column if exists email;
       notify pgrst, 'reload schema';`,
    );
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(await stack().sql("select column_name from information_schema.columns where table_name = 'ops_operators' and column_name in ('email', 'password_changed_at')")).toEqual([]);
  });

  it("the whole 0014 surface and the lifecycle ledger run without 0024's columns", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: HASH });
    expect((await a.findOperatorByDisplayName("bren north"))?.id).toBe(op.id);
    expect((await a.getOperator(op.id))?.secretScrypt).toBe(HASH);
    expect((await a.listOperators()).map((o) => o.id)).toEqual([op.id]);
    await a.setOperatorSecret(op.id, "scrypt$16384$8$1$c2FsdA$bmV3");
    const session = await a.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3_600_000) });
    expect((await a.getLiveSession(session.id))?.operator.id).toBe(op.id);
    await a.revokeSession(session.id);
    expect(await a.getLiveSession(session.id)).toBeNull();
    await a.appendAudit({ operatorId: op.id, action: "test.pre0024", target: "t" });
    const ledger = postgresLifecycleLedger({ env: stack().restEnv, logger: silentDbLogger, maxAttempts: 1 });
    expect((await ledger.list({ actions: ["test.pre0024"], since: new Date(0) })).map((r) => r.action)).toEqual(["test.pre0024"]);
    await a.disableOperator(op.id);
    expect((await a.getOperator(op.id))?.disabledAt).not.toBeNull();
  });

  it("each email method that names 0024's columns fails as a DbError, and nothing is written", async () => {
    const a = accounts();
    const op = await a.createOperator({ displayName: "Bren North", secretScrypt: HASH });
    const fails = async (run: () => Promise<unknown>) => {
      const error = await run().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(DbError);
    };
    await fails(() => a.findOperatorByEmail("bren@example.com"));
    await fails(() => a.getOperatorCredential(op.id));
    await fails(() => a.createEmailOperator({ displayName: "Other", email: "o@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    await fails(() => a.setOperatorEmail(op.id, { email: "bren@example.com", secretScrypt: HASH, passwordChangedAt: AT }));
    await fails(() => a.setOperatorPassword(op.id, { secretScrypt: HASH, passwordChangedAt: AT }));
    expect(await stack().sql("select display_name, secret_scrypt from ops_operators")).toEqual([{ display_name: "Bren North", secret_scrypt: HASH }]);
    // revokeOperatorSessions names only 0014's ops_sessions columns, so it works without 0024.
    await a.insertWriteSession({ operatorId: op.id, expiresAt: new Date(Date.now() + 3_600_000) });
    expect(await a.revokeOperatorSessions(op.id)).toBe(1);
  });
});
