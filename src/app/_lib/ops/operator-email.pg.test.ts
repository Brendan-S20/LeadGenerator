import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0024 (ADR-0029 decision 1): ops_operators gains `email`, stored
// as the one normalizeEmail writes it (trimmed, lower case) and unique where
// not null, and `password_changed_at`. One trigger refuses an email that is
// not normalized, an email without a password set under the new rules, and an
// email set back to null. Proven against a scratch cluster with every
// migration applied, as the service role the app and the CLI use. The
// precondition refuses a second run; the reverse runs by its stated steps and
// 0024 applies again. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("ops/operator-email.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0024_ops_operator_email.sql"), "utf8");

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const HASH = "scrypt$16384$8$1$c2FsdA$aGFzaA";

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function operator(s: ScratchStack, name: string, email: string | null): Promise<string> {
  const cols = email === null ? "" : ", email, password_changed_at";
  const vals = email === null ? "" : `, '${email}', now()`;
  await s.sqlAs("service_role", `insert into ops_operators (display_name, secret_scrypt${cols}) values ('${name}', '${HASH}'${vals});`);
  const [row] = await s.sql<{ id: string }>(`select id from ops_operators where display_name = '${name}'`);
  return row!.id;
}

describe.skipIf(!config)("scratch Postgres: operator email and password_changed_at (0024)", () => {
  const stack = useScratchStack(config);

  it("stores a normalized email with its password time, and many operators may have none", async () => {
    const s = stack();
    const id = await operator(s, "Brendan", "bren@example.com");
    await operator(s, "Legacy one", null);
    await operator(s, "Legacy two", null);
    const [row] = await s.sql<{ email: string; set: boolean }>(`select email, password_changed_at is not null as set from ops_operators where id = '${id}'`);
    expect(row).toEqual({ email: "bren@example.com", set: true });
  });

  it("refuses an email that is not trimmed and lower case, at insert and at update", async () => {
    const s = stack();
    for (const bad of ["Bren@example.com", " bren@example.com", "bren@example.com "]) {
      expect(await rejects(() => operator(s, `x${bad.length}${bad.trim()}`, bad)), bad).toMatch(/0024: ops_operators.email must be normalized/);
    }
    const id = await operator(s, "Brendan", "bren@example.com");
    expect(await rejects(() => s.sqlAs("service_role", `update ops_operators set email = 'BREN@example.com' where id = '${id}';`))).toMatch(
      /0024: ops_operators.email must be normalized/,
    );
  });

  it("is unique where not null", async () => {
    const s = stack();
    await operator(s, "Brendan", "bren@example.com");
    expect(await rejects(() => operator(s, "Someone", "bren@example.com"))).toMatch(/ops_operators_email_key/);
  });

  it("an email needs a password set under the new rules: no email without password_changed_at", async () => {
    const s = stack();
    expect(
      await rejects(() => s.sqlAs("service_role", `insert into ops_operators (display_name, secret_scrypt, email) values ('Brendan', '${HASH}', 'bren@example.com');`)),
    ).toMatch(/0024: an operator email needs password_changed_at/);
    const id = await operator(s, "Legacy", null);
    expect(await rejects(() => s.sqlAs("service_role", `update ops_operators set email = 'legacy@example.com' where id = '${id}';`))).toMatch(
      /0024: an operator email needs password_changed_at/,
    );
    // set-email: the email and the new password in one update.
    await s.sqlAs("service_role", `update ops_operators set email = 'legacy@example.com', secret_scrypt = '${HASH}', password_changed_at = now() where id = '${id}';`);
    const id2 = await operator(s, "Brendan", "bren@example.com");
    expect(await rejects(() => s.sqlAs("service_role", `update ops_operators set password_changed_at = null where id = '${id2}';`))).toMatch(
      /0024: an operator email needs password_changed_at/,
    );
  });

  it("an email is never set back to null, though it may change to another address", async () => {
    const s = stack();
    const id = await operator(s, "Brendan", "bren@example.com");
    expect(await rejects(() => s.sqlAs("service_role", `update ops_operators set email = null where id = '${id}';`))).toMatch(
      /0024: an operator email cannot be set back to null/,
    );
    await s.sqlAs("service_role", `update ops_operators set email = 'brendan@example.com' where id = '${id}';`);
    await s.sqlAs("service_role", `update ops_operators set password_changed_at = now(), disabled_at = now() where id = '${id}';`);
    const [row] = await s.sql<{ email: string }>(`select email from ops_operators where id = '${id}'`);
    expect(row!.email).toBe("brendan@example.com");
  });

  it("anon and authenticated still read nothing", async () => {
    const s = stack();
    await operator(s, "Brendan", "bren@example.com");
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, "select email from ops_operators;")), role).toMatch(/permission denied/);
    }
  });

  it("the precondition refuses a second run, and changes nothing", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0024: ops_operators.email already exists/);
  });

  it("reverses by its stated steps, then applies again in one transaction", async () => {
    const s = stack();
    await operator(s, "Brendan", "bren@example.com");
    await s.sqlAs("postgres", reverseSql());
    const cols = await s.sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_schema = 'public' and table_name = 'ops_operators' and column_name in ('email', 'password_changed_at')",
    );
    expect(cols).toEqual([]);
    const [kept] = await s.sql<{ n: number }>("select count(*)::int as n from ops_operators");
    expect(kept!.n).toBe(1);
    await s.sqlAs("postgres", `begin;\n${MIGRATION}\ncommit;`);
    const id = await operator(s, "Second", "second@example.com");
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
  });
});
