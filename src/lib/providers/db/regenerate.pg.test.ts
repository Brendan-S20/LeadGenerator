/**
 * The real `postgresDb().sites` clear-failed primitive against the live schema
 * on scratch Postgres, through PostgREST 12, the way the live project serves it.
 * Sprint 2026-09-26-aa (ADR-0022 decision 6c): `supersedeFailed`, the audited
 * status move behind the generation console's clear-failed control. Its twin
 * `supersedeReady` was removed in sprint 2026-09-27-ff wave 3 (ADR-0023
 * decision 8): a regenerate swaps through `promote`, and nothing supersedes a
 * served row any other way. The same semantics run over the fake in
 * `fake.test.ts`; this run proves PostgREST's filtered update answers the
 * adapter as the fake says it does. Skips loudly without a cluster (see
 * src/app/_lib/testing/scratch-postgres.ts).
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

describe.skipIf(!config)("the clear-failed primitive on scratch Postgres", () => {
  const stack = useScratchStack(config);

  async function seedTenant(slug: string): Promise<void> {
    const s = stack();
    const orgId = (await s.db.organizations.getIdByName("The North")) as string;
    await s.db.tenants.insert({ orgId, slug });
  }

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

  it("supersede-failed never touches the served row (ADR-0023 decision 8)", async () => {
    const s = stack();
    const slug = "alpha-roofing";
    await seedTenant(slug);
    const { site: served } = await s.db.sites.insertGeneration(slug, base);

    expect(await s.db.sites.supersedeFailed(slug)).toEqual({ superseded: false });
    expect((await s.db.sites.getReady(slug))?.id).toBe(served.id);
    expect(await s.sql<{ status: string }>(`select status from sites`)).toEqual([{ status: "ready" }]);
  });

  it("the sites namespace has no move that supersedes a ready row", () => {
    const sites = stack().db.sites as unknown as Record<string, unknown>;
    expect(sites.supersedeReady).toBeUndefined();
  });

  it("supersede-failed on a tenant with nothing failed is a no-op", async () => {
    const s = stack();
    const slug = "clean-tenant";
    await seedTenant(slug);
    expect(await s.db.sites.supersedeFailed(slug)).toEqual({ superseded: false });
  });

  it("an unknown slug is a no-op, never a throw", async () => {
    const s = stack();
    expect(await s.db.sites.supersedeFailed("nobody-here")).toEqual({ superseded: false });
  });

  it("two concurrent supersede-failed calls do not both win: exactly one clears the row", async () => {
    const s = stack();
    const slug = "gamma-electric";
    await seedTenant(slug);
    await s.db.sites.recordFailure(slug, { error: "QA gate failed", at: "2026-09-26T13:00:00.000Z", qaReport: { findings: [] } });

    const [a, b] = await Promise.all([s.db.sites.supersedeFailed(slug), s.db.sites.supersedeFailed(slug)]);
    // The filtered update (tenant_id, status = 'qa_failed') matches at most one
    // row; the loser re-checks the row post-lock, finds it no longer failed,
    // and supersedes nothing.
    expect([a.superseded, b.superseded].filter(Boolean)).toHaveLength(1);

    const rows = await s.sql<{ status: string; count: number }>(`select status, count(*)::int as count from sites group by status`);
    expect(rows).toEqual([{ status: "superseded", count: 1 }]);
  });
});
