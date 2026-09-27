/**
 * The real `postgresDb().sites` promote against migration 0013 on scratch
 * Postgres, through PostgREST 12, the way the live project will serve it.
 * ADR-0019 decision 6. The same contract runs over the fake in
 * `promote-fake.test.ts`; this run proves 0013's function, its SQLSTATEs and
 * its one transaction answer the adapter as the fake says they do. Skips
 * loudly without a cluster (see src/app/_lib/testing/scratch-postgres.ts).
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { promoteContract } from "./promote-contract";

const config = requireScratchOrAnnounceSkip("providers/db/promote.pg.test.ts");

describe.skipIf(!config)("the site promote on scratch Postgres with 0013", () => {
  const stack = useScratchStack(config);

  promoteContract({
    db: () => stack().db,
    async seed(db, slugs) {
      const orgId = (await db.organizations.getIdByName("The North")) as string;
      for (const slug of slugs) await db.tenants.insert({ orgId, slug });
    },
  });

  it("the promote is one RPC to promote_site, and the rows it leaves are exactly 0013's", async () => {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    await s.db.tenants.insert({ orgId, slug: "alpha-roofing" });
    const base = {
      planJson: { schema: 1 },
      channel: "fixture-replay",
      costUsd: 0,
      ms: 5,
      startedAt: "2026-09-25T12:00:00.000Z",
      finishedAt: "2026-09-25T12:00:01.000Z",
      qaReport: { passed: true },
      pages: [{ path: "/", title: "Home", sections: { path: "/" }, renderedHtml: "<html>v1</html>" }],
    };
    const { site: v1 } = await s.db.sites.insertGeneration("alpha-roofing", base);
    const result = await s.db.sites.promote("alpha-roofing", { replaces: v1.id, output: { ...base, pages: [{ ...base.pages[0]!, renderedHtml: "<html>v2</html>" }] } });
    expect(result.outcome).toBe("promoted");
    const rows = await s.sql<{ version: number; status: string; pages: number }>(
      `select s.version, s.status, (select count(*)::int from site_pages p where p.site_id = s.id) as pages from sites s order by s.version`,
    );
    expect(rows).toEqual([
      { version: 1, status: "superseded", pages: 1 },
      { version: 2, status: "ready", pages: 1 },
    ]);
    await s.db.sites.recordPromoteFailure("alpha-roofing", { error: "promote: gate", at: "2026-09-25T13:00:00.000Z", qaReport: { findings: [] } });
    const [marked] = await s.sql<Record<string, unknown>>(
      `select version, status, channel, last_error, plan_json, (select count(*)::int from site_pages p where p.site_id = s.id) as pages from sites s where version = 3`,
    );
    expect(marked).toEqual({ version: 3, status: "superseded", channel: "promote_failed", last_error: "promote: gate", plan_json: {}, pages: 0 });

    // ADR-0023 decision 4: the second mark, with the spend in the columns 0001 gave it, and v2 still served.
    await s.db.sites.recordRegenerateDiscard("alpha-roofing", {
      reason: "unchanged",
      costUsd: 0.4512,
      ms: 88123.4,
      startedAt: "2026-09-27T10:00:00.000Z",
      finishedAt: "2026-09-27T10:01:28.123Z",
    });
    const [discarded] = await s.sql<Record<string, unknown>>(
      `select version, status, channel, last_error, gen_cost_usd::text as cost, gen_ms, (select count(*)::int from site_pages p where p.site_id = s.id) as pages from sites s where version = 4`,
    );
    expect(discarded).toEqual({ version: 4, status: "superseded", channel: "regenerate_discarded", last_error: "unchanged", cost: "0.4512", gen_ms: 88123, pages: 0 });
    const ready = await s.sql<{ version: number }>(`select version from sites where status = 'ready'`);
    expect(ready).toEqual([{ version: 2 }]);
  });
});
