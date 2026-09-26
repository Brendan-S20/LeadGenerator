/**
 * The real `postgresDb().sites` regeneration primitives against the live schema
 * on scratch Postgres, through PostgREST 12, the way the live project serves it.
 * Sprint 2026-09-26-aa (ADR-0022 decision 6c): `supersedeReady` and
 * `supersedeFailed`, the audited status moves behind the generation console's
 * regenerate and clear-failed controls. The same semantics run over the fake in
 * `fake.test.ts`; this run proves 0008's one-ready-row partial index and
 * PostgREST's filtered update answer the adapter as the fake says they do.
 * Skips loudly without a cluster (see src/app/_lib/testing/scratch-postgres.ts).
 */

import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";

const config = requireScratchOrAnnounceSkip("providers/db/regenerate.pg.test.ts");

const base = {
  planJson: { schema: 1 },
  channel: "fixture-replay",
  costUsd: 0,
  ms: 5,
  startedAt: "2026-09-26T12:00:00.000Z",
  finishedAt: "2026-09-26T12:00:01.000Z",
  qaReport: { passed: true },
  pages: [{ path: "/", title: "Home", sections: { path: "/" }, renderedHtml: "<html>v1</html>" }],
};

describe.skipIf(!config)("the generation regeneration primitives on scratch Postgres with 0008", () => {
  const stack = useScratchStack(config);

  async function seedTenant(slug: string): Promise<void> {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    await s.db.tenants.insert({ orgId, slug });
  }

  it("supersede-ready archives the served row, makes the tenant eligible, and a fresh generate yields the next version with 0008 never seeing two ready", async () => {
    const s = stack();
    const slug = "alpha-roofing";
    await seedTenant(slug);

    const { site: v1 } = await s.db.sites.insertGeneration(slug, base);
    expect(v1.version).toBe(1);
    expect((await s.db.sites.getReady(slug))?.id).toBe(v1.id);

    const superseded = await s.db.sites.supersedeReady(slug);
    expect(superseded).toEqual({ superseded: true });

    // Eligible again: nothing served, no failure.
    expect(await s.db.sites.getReady(slug)).toBeNull();
    expect(await s.db.sites.getLatestFailure(slug)).toBeNull();

    // The fresh generation (what requestSite reaches through the store) lands a
    // new ready row at the next version; 0008 never allowed two ready at once.
    const { inserted, site: v2 } = await s.db.sites.insertGeneration(slug, {
      ...base,
      pages: [{ ...base.pages[0]!, renderedHtml: "<html>v2</html>" }],
    });
    expect(inserted).toBe(true);
    expect(v2.version).toBe(2);

    const rows = await s.sql<{ version: number; status: string }>(`select version, status from sites order by version`);
    expect(rows).toEqual([
      { version: 1, status: "superseded" },
      { version: 2, status: "ready" },
    ]);
  });

  it("supersede-ready on a tenant with nothing served is a no-op", async () => {
    const s = stack();
    const slug = "no-served";
    await seedTenant(slug);
    expect(await s.db.sites.supersedeReady(slug)).toEqual({ superseded: false });
  });

  it("supersede-failed clears a stuck qa_failed generation and makes the tenant eligible", async () => {
    const s = stack();
    const slug = "beta-plumbing";
    await seedTenant(slug);

    await s.db.sites.recordFailure(slug, { error: "QA gate failed", at: "2026-09-26T13:00:00.000Z", qaReport: { findings: [] } });
    expect(await s.db.sites.getLatestFailure(slug)).not.toBeNull();

    const cleared = await s.db.sites.supersedeFailed(slug);
    expect(cleared).toEqual({ superseded: true });

    // Eligible again: no failure, nothing served.
    expect(await s.db.sites.getLatestFailure(slug)).toBeNull();
    expect(await s.db.sites.getReady(slug)).toBeNull();

    const [row] = await s.sql<{ status: string }>(`select status from sites`);
    expect(row).toEqual({ status: "superseded" });
  });

  it("supersede-failed on a tenant with nothing failed is a no-op", async () => {
    const s = stack();
    const slug = "clean-tenant";
    await seedTenant(slug);
    expect(await s.db.sites.supersedeFailed(slug)).toEqual({ superseded: false });
  });

  it("an unknown slug is a no-op, never a throw", async () => {
    const s = stack();
    expect(await s.db.sites.supersedeReady("nobody-here")).toEqual({ superseded: false });
    expect(await s.db.sites.supersedeFailed("nobody-here")).toEqual({ superseded: false });
  });

  it("two concurrent supersede-ready calls do not both win: exactly one archives the row", async () => {
    const s = stack();
    const slug = "gamma-electric";
    await seedTenant(slug);
    await s.db.sites.insertGeneration(slug, base);

    const [a, b] = await Promise.all([s.db.sites.supersedeReady(slug), s.db.sites.supersedeReady(slug)]);
    // The filtered update (tenant_id, status = 'ready') matches at most one row;
    // the loser re-checks the row post-lock, finds it no longer ready, and
    // supersedes nothing.
    expect([a.superseded, b.superseded].filter(Boolean)).toHaveLength(1);

    const rows = await s.sql<{ status: string; count: number }>(
      `select status, count(*)::int as count from sites group by status`,
    );
    expect(rows).toEqual([{ status: "superseded", count: 1 }]);
  });
});
