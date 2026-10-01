import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0022 (PB1 option B): practiceArea joins both of 0021's field
// CHECKs, and nothing else changes. Proven against a scratch cluster with
// every migration applied: the new key inserts in both tables, everything
// 0021 refused is still refused, the precondition refuses a second run, and
// the reverse refuses while a row names practiceArea, then restores 0021's
// lists and lets 0022 apply again. Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sites/practice-area.pg.test.ts");
const MIGRATION = readFileSync(join(process.cwd(), "supabase/migrations/0022_practice_area_fact.sql"), "utf8");

function reverseSql(): string {
  const block = MIGRATION.slice(MIGRATION.indexOf("-- ------------------------------------------------------------------ reverse"));
  return block
    .split("\n")
    .filter((line) => line.startsWith("--   "))
    .map((line) => line.slice(5))
    .join("\n");
}

const V1 = "a".repeat(64);
const DIGEST = "c".repeat(64);

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string): Promise<string> {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = 'The North';`);
  const [row] = await s.sql<{ id: string }>(`select id from tenants where slug = '${slug}'`);
  return row!.id;
}

const attestation = (tenantId: string, field: string) =>
  `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor, facts_version, confirmation_id)
   values ('${tenantId}', '${field}', 'operator', false, 'no_suggestion_shown', '${DIGEST}', 'I checked every fact above.', 'acct_1', '${V1}', gen_random_uuid());`;

const correction = (tenantId: string, fields: string) =>
  `insert into fact_corrections (tenant_id, facts_version, fields, note, reported_by) values ('${tenantId}', '${V1}', ${fields}, '', 'acct_1');`;

describe.skipIf(!config)("scratch Postgres: practiceArea is a confirmable fact (0022)", () => {
  const stack = useScratchStack(config);

  it("admits practiceArea in an attestation and in a report, and still refuses what 0021 refused", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    await s.sqlAs("service_role", attestation(id, "practiceArea"));
    await s.sqlAs("service_role", attestation(id, "gallery"));
    await s.sqlAs("service_role", correction(id, "array['practiceArea','phone']"));
    for (const bad of ["tenantId", "sample", "practicearea", "rating"]) {
      expect(await rejects(() => s.sqlAs("service_role", attestation(id, bad))), bad).toMatch(/fact_attestations_field_check/);
    }
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "array['practiceArea','sample']")))).toMatch(/fact_corrections_fields_check/);
  });

  it("the precondition refuses a second run, and changes nothing", async () => {
    const s = stack();
    expect(await rejects(() => s.sqlAs("postgres", MIGRATION))).toMatch(/0022: practiceArea is already a confirmable field/);
    const id = await tenant(s, "pb-firm");
    await s.sqlAs("service_role", attestation(id, "practiceArea"));
  });

  it("the reverse refuses while a row names practiceArea, and drops nothing", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    await s.sqlAs("service_role", attestation(id, "practiceArea"));
    expect(await rejects(() => s.sqlAs("postgres", reverseSql()))).toMatch(/0022 reverse refused: rows name practiceArea/);
    await s.sqlAs("service_role", correction(id, "array['practiceArea']"));
  });

  it("the reverse refuses for a report alone, too", async () => {
    const s = stack();
    const id = await tenant(s, "pb-firm");
    await s.sqlAs("service_role", correction(id, "array['practiceArea']"));
    expect(await rejects(() => s.sqlAs("postgres", reverseSql()))).toMatch(/0022 reverse refused: rows name practiceArea/);
  });

  it("reverses by its stated steps to 0021's lists, then applies again in one transaction", async () => {
    const s = stack();
    await s.sqlAs("postgres", reverseSql());
    const id = await tenant(s, "pb-firm");
    expect(await rejects(() => s.sqlAs("service_role", attestation(id, "practiceArea")))).toMatch(/fact_attestations_field_check/);
    expect(await rejects(() => s.sqlAs("service_role", correction(id, "array['practiceArea']")))).toMatch(/fact_corrections_fields_check/);
    await s.sqlAs("service_role", attestation(id, "gallery"));
    await s.sqlAs("postgres", `begin;\n${MIGRATION}\ncommit;`);
    await s.sqlAs("service_role", attestation(id, "practiceArea"));
    await s.sqlAs("service_role", correction(id, "array['practiceArea']"));
  });
});
