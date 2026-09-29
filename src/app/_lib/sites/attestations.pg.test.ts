import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { CONFIRMABLE_FACT_KEYS } from "./attestations";

// Migration 0021 (L10-kk2): the widened fact_attestations field CHECK, the
// fact version and confirmation group, and fact_corrections with its guard,
// its grants and RLS. Proven by insert and update attempts against a scratch
// cluster, with tenant isolation for attestations exercised as an end user
// through the 0001 policies, and the reversal run and re-applied. The db
// provider's two tables are owed (integrations-engineer), so the supabase-js
// wire path is not exercised here yet. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sites/attestations.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0021_fact_confirmation.sql"), "utf8");

/** The indented SQL lines of the reverse comment block. */
function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const V1 = "a".repeat(64);
const V2 = "b".repeat(64);
const DIGEST = "c".repeat(64);
const USER_A = "11111111-1111-4111-8111-111111111111";
const USER_B = "22222222-2222-4222-8222-222222222222";

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, org = "The North"): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

function attestation(tenantId: string, field: string, over: { version?: string | null; group?: string | null } = {}): string {
  const version = over.version === undefined ? `'${V1}'` : over.version === null ? "null" : `'${over.version}'`;
  const group = over.group === undefined ? "gen_random_uuid()" : over.group === null ? "null" : `'${over.group}'`;
  return `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor, facts_version, confirmation_id)
    values ('${tenantId}', '${field}', 'operator', false, 'no_suggestion_shown', '${DIGEST}', 'I checked every fact above.', 'acct_1', ${version}, ${group});`;
}

function correction(tenantId: string, fields: string, note: string, version = V1): string {
  return `insert into fact_corrections (tenant_id, facts_version, fields, note, reported_by)
    values ('${tenantId}', '${version}', ${fields}, '${note.replace(/'/g, "''")}', 'acct_1');`;
}

describe.skipIf(!config)("scratch Postgres: fact confirmation (0021)", () => {
  const stack = useScratchStack(config);

  it("admits every confirmable fact key, 0001's nine included, and nothing else", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    for (const key of CONFIRMABLE_FACT_KEYS) await s.sqlAs("service_role", attestation(id, key));
    const rows = await s.sql<{ n: number }>(`select count(*)::int as n from fact_attestations where tenant_id = '${id}'`);
    expect(rows[0]!.n).toBe(CONFIRMABLE_FACT_KEYS.length);
    for (const bad of ["tenantId", "sample", "rating", "reviewCount", "Hours"]) {
      expect(await rejects(() => s.sqlAs("service_role", attestation(id, bad))), bad).toMatch(/fact_attestations_field_check/);
    }
  });

  it("a version and a group come together, a version is a sha256, and the CONFIRM wizard's rows (neither) still insert", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", attestation(id, "displayName", { version: null, group: null }));
    expect(await rejects(() => s.sqlAs("service_role", attestation(id, "phone", { version: V1, group: null })))).toMatch(/fact_attestations_version_group/);
    expect(await rejects(() => s.sqlAs("service_role", attestation(id, "phone", { version: null })))).toMatch(/fact_attestations_version_group/);
    expect(await rejects(() => s.sqlAs("service_role", attestation(id, "phone", { version: "not-a-digest" })))).toMatch(/check/);
  });

  it("a confirmation row never changes and is never deleted, for any role (0001's trigger still holds)", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", attestation(id, "hours"));
    for (const role of ["service_role", "postgres"]) {
      expect(await rejects(() => s.sqlAs(role, `update fact_attestations set facts_version = '${V2}';`))).toMatch(/append-only/);
      expect(await rejects(() => s.sqlAs(role, "delete from fact_attestations;"))).toMatch(/append-only/);
    }
  });

  it("tenant isolation: an owner reads and writes only their own tenant's attestations", async () => {
    const s = stack();
    await s.sqlAs(
      "postgres",
      `insert into organizations (name) values ('Org A'), ('Org B');
       insert into auth.users (id) values ('${USER_A}'), ('${USER_B}');
       insert into org_members (org_id, user_id, role) select id, '${USER_A}', 'owner' from organizations where name = 'Org A';
       insert into org_members (org_id, user_id, role) select id, '${USER_B}', 'owner' from organizations where name = 'Org B';`,
    );
    const a = await tenant(s, "alpha-roofing", "Org A");
    const b = await tenant(s, "beta-plumbing", "Org B");
    await s.sqlAs("service_role", attestation(a, "phone"));
    await s.sqlAs("service_role", attestation(b, "phone"));
    await s.sqlAs("service_role", attestation(b, "hours"));

    // User A sees exactly A's one row, none of B's.
    await s.sqlAs(
      "authenticated",
      `set request.jwt.claim.sub = '${USER_A}';
       do $$ begin
         if (select count(*) from fact_attestations) <> 1 then raise exception 'ISOLATION: A saw % rows', (select count(*) from fact_attestations); end if;
         if exists (select 1 from fact_attestations where tenant_id = '${b}') then raise exception 'ISOLATION: A saw B'; end if;
       end $$;`,
    );
    await s.sqlAs(
      "authenticated",
      `set request.jwt.claim.sub = '${USER_B}';
       do $$ begin
         if (select count(*) from fact_attestations) <> 2 then raise exception 'ISOLATION: B saw % rows', (select count(*) from fact_attestations); end if;
       end $$;`,
    );
    // User A cannot write a confirmation onto B's tenant.
    expect(await rejects(() => s.sqlAs("authenticated", `set request.jwt.claim.sub = '${USER_A}';\n${attestation(b, "email")}`))).toMatch(
      /row-level security/,
    );
    // And fact_corrections is closed to end users entirely.
    await s.sqlAs("service_role", correction(b, "array['phone']", "wrong number"));
    expect(await rejects(() => s.sqlAs("authenticated", `set request.jwt.claim.sub = '${USER_B}';\nselect * from fact_corrections;`))).toMatch(
      /permission denied/,
    );
  });

  it("a correction names confirmable facts or says something, and caps the note at 1000", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", correction(id, "array['phone','hours']", "The phone is our old one."));
    await s.sqlAs("service_role", correction(id, "'{}'", "Only a note."));
    await s.sqlAs("service_role", correction(id, "array['licenses']", ""));
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "'{}'", "   ")))).toMatch(/fact_corrections_says_something/);
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "array['rating']", "x")))).toMatch(/check/);
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "'{}'", "x".repeat(1001))))).toMatch(/check/);
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "'{}'", "x", "short")))).toMatch(/check/);
    await s.sqlAs("service_role", correction(id, "'{}'", "x".repeat(1000)));
  });

  it("a correction is resolved once, whole, by the three resolution columns, and nothing else about it changes", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", correction(id, "array['phone']", "old number"));
    const [row] = await s.sql<{ id: string }>("select id from fact_corrections");
    const where = `where id = '${row!.id}'`;

    expect(await rejects(() => s.sqlAs("service_role", `update fact_corrections set resolved_at = now() ${where};`))).toMatch(
      /fact_corrections_resolution_whole/,
    );
    expect(
      await rejects(() => s.sqlAs("service_role", `update fact_corrections set resolved_at = now(), resolved_by = 'Brendan', resolution = 'fixed_it' ${where};`)),
    ).toMatch(/check/);
    // The note is not one of service_role's columns, and the guard refuses it for the owner too.
    expect(await rejects(() => s.sqlAs("service_role", `update fact_corrections set note = 'edited' ${where};`))).toMatch(/permission denied/);
    expect(await rejects(() => s.sqlAs("postgres", `update fact_corrections set note = 'edited' ${where};`))).toMatch(/immutable/);

    await s.sqlAs("service_role", `update fact_corrections set resolved_at = now(), resolved_by = 'Brendan', resolution = 'no_change_needed' ${where};`);
    expect(
      await rejects(() => s.sqlAs("service_role", `update fact_corrections set resolved_at = now(), resolved_by = 'Someone', resolution = 'facts_updated' ${where};`)),
    ).toMatch(/cannot be changed once recorded/);
    expect(await rejects(() => s.sqlAs("service_role", "delete from fact_corrections;"))).toMatch(/permission denied/);
    expect(await rejects(() => s.sqlAs("postgres", "delete from fact_corrections;"))).toMatch(/append-only/);
  });

  it("anon and authenticated can do nothing with fact_corrections; RLS is on with no policies", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    for (const role of ["anon", "authenticated"]) {
      expect(await rejects(() => s.sqlAs(role, "select * from fact_corrections;")), role).toMatch(/permission denied/);
      expect(await rejects(() => s.sqlAs(role, correction(id, "array['phone']", "x"))), role).toMatch(/permission denied/);
    }
    const [table] = await s.sql<{ rls: boolean }>("select relrowsecurity as rls from pg_class where relname = 'fact_corrections'");
    expect(table?.rls).toBe(true);
    expect(await s.sql("select policyname from pg_policies where tablename = 'fact_corrections'")).toEqual([]);
  });

  it("a tenant with a report is never purged: the foreign key restricts the delete", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", correction(id, "array['phone']", "x"));
    // 0019's guard passes this bare preview (no claim, no ledger rows it knows
    // of), so the refusal is 0021's restrict.
    expect(await rejects(() => s.sqlAs("postgres", `delete from tenants where id = '${id}';`))).toMatch(/foreign key/);
  });

  it("the reverse refuses while any owner report exists, and drops nothing (KK6)", async () => {
    const s = stack();
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", correction(id, "array['phone']", "x"));
    expect(await rejects(() => s.sqlAs("postgres", reverseSql()))).toMatch(/0021 reverse refused: fact_corrections holds owner reports/);
    expect(await s.sql("select 1 from fact_corrections")).toHaveLength(1);
    const cols = await s.sql("select 1 from information_schema.columns where table_name = 'fact_attestations' and column_name = 'facts_version'");
    expect(cols).toHaveLength(1);
  });

  it("applies in one transaction, as the ruling asks", async () => {
    const s = stack();
    // Reversed with no reports, then 0021 inside begin/commit: the CHECK swap cannot come apart.
    await s.sqlAs("postgres", reverseSql());
    await s.sqlAs("postgres", `begin;\n${MIGRATION}\ncommit;`);
    const id = await tenant(s, "alpha-roofing");
    await s.sqlAs("service_role", attestation(id, "freeOffers"));
    await s.sqlAs("service_role", correction(id, "array['acceptsTexts']", "We do not take texts."));
  });

  it("reverses by its stated steps, restoring 0001's nine keys, then applies again", async () => {
    const s = stack();
    await s.sqlAs("postgres", reverseSql());
    expect(await s.sql("select 1 from pg_class where relname = 'fact_corrections'")).toEqual([]);
    const cols = await s.sql<{ column_name: string }>(
      "select column_name from information_schema.columns where table_name = 'fact_attestations' and column_name in ('facts_version','confirmation_id')",
    );
    expect(cols).toEqual([]);
    const id = await tenant(s, "alpha-roofing");
    const wizard = (field: string) =>
      `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording)
       values ('${id}', '${field}', 'typed', false, 'no_suggestion_shown', '${DIGEST}', 'x');`;
    await s.sqlAs("service_role", wizard("phone"));
    expect(await rejects(() => s.sqlAs("service_role", wizard("hours")))).toMatch(/fact_attestations_field_check/);

    // The precondition refuses a second run on top of itself, then the
    // migration applies cleanly on the reversed schema.
    await s.sqlAs("postgres", MIGRATION);
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0021: fact_corrections already exists/);
    await s.sqlAs("service_role", attestation(id, "hours"));
  });
});
