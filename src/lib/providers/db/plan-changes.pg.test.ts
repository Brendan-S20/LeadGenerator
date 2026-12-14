import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";

// Migration 0082 on a scratch cluster: one row per running plan, once, and
// none for a plan that is not running or already has a record.

const config = requireScratchOrAnnounceSkip("providers/db/plan-changes.pg.test.ts");
const BACKFILL = readFileSync(join(process.cwd(), "supabase/migrations/0082_plan_changes_backfill.sql"), "utf8");

describe.skipIf(!config)("scratch Postgres: the plan record backfill (0082)", () => {
  const stack = useScratchStack(config);

  it("writes the current plan of running subscriptions only, once", async () => {
    const s = stack();
    await s.sqlAs(
      "postgres",
      `insert into organizations (name) values ('Org');
       insert into tenants (org_id, slug) select id, x from organizations, unnest(array['running','ended','recorded']) x where name = 'Org';
       insert into subscriptions (tenant_id, state, tier) select id, case slug when 'ended' then 'canceled' else 'active' end, 'growth' from tenants;
       insert into subscription_plan_changes (tenant_id, tier, effective_at) select id, 'command', '2026-01-01Z' from tenants where slug = 'recorded';`,
    );
    await s.sqlAs("postgres", BACKFILL);
    await s.sqlAs("postgres", BACKFILL);
    const rows = await s.sql<{ slug: string; tier: string }>(`select t.slug, c.tier from subscription_plan_changes c join tenants t on t.id = c.tenant_id order by t.slug`);
    expect(rows).toEqual([
      { slug: "recorded", tier: "command" },
      { slug: "running", tier: "growth" },
    ]);
  });
});
