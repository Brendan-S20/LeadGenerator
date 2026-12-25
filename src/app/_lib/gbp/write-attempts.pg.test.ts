import { describe, expect, it } from "vitest";
import { pgHelpersOf } from "@/lib/providers/db/postgres";
import { requireScratchOrAnnounceSkip, useScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { postgresDriftItemStore } from "./drift-store-postgres";
import { postgresGbpStore } from "./store-postgres";
import { postgresProfileWriteAttemptStore } from "./write-attempts";

/**
 * Migration 0091 (issue #64) and the reopen of a claimed drift item (0075) on
 * a scratch cluster, through the real adapter and PostgREST. Skips loudly
 * without a cluster.
 */

const config = requireScratchOrAnnounceSkip("app/_lib/gbp/write-attempts.pg.test.ts");
const SLUG = "alpha-plumbing";
// The tests share one database, so the second has its own tenant.
const OTHER = "beta-plumbing";
const NOW = new Date();

describe.skipIf(!config)("scratch Postgres: profile write attempts (0091)", () => {
  const stack = useScratchStack(config);

  async function helpers(slug: string, org: string) {
    const s = stack();
    await s.sqlAs("postgres", `insert into organizations (name) values ('${org}'); insert into tenants (org_id, slug) select id, '${slug}' from organizations where name = '${org}';`);
    return pgHelpersOf(s.db)!;
  }

  it("records one open write per location, reads it back, confirms and closes it", async () => {
    const h = await helpers(SLUG, "Org A");
    const grant = await postgresGbpStore(h).grant({ tenantSlug: SLUG, class: "profile_info", grantedBy: "owner:acct_owner", grantedAt: NOW, method: "portal_toggle", evidence: "the words shown" });
    const attempts = postgresProfileWriteAttemptStore(h);
    const attempt = {
      attemptId: "22222222-2222-4222-8222-222222222222",
      tenantSlug: SLUG,
      locationId: "9876543210",
      connectionId: "33333333-3333-4333-8333-333333333333",
      grantId: grant.id,
      changes: [{ field: "phone" as const, label: "Phone number", after: "313-555-0142" }],
      attemptedAt: NOW.toISOString(),
    };
    expect(await attempts.check(SLUG, attempt.locationId)).toBe("free");
    expect(await attempts.open(attempt)).toBe(true);
    expect(await attempts.open({ ...attempt, attemptId: "44444444-4444-4444-8444-444444444444" })).toBe(false);
    expect(await attempts.check(SLUG, attempt.locationId)).toBe("held");
    await attempts.confirm(SLUG, attempt.attemptId, NOW.toISOString());
    expect(await attempts.all()).toEqual([{ ...attempt, confirmedAt: NOW.toISOString() }]);
    expect(await attempts.read(SLUG, attempt.locationId)).toEqual({ attemptedAt: NOW.toISOString(), confirmedAt: NOW.toISOString() });
    await attempts.close(SLUG, attempt.attemptId);
    expect(await attempts.all()).toEqual([]);
    expect(await attempts.read(SLUG, attempt.locationId)).toBeNull();
  });

  it("gives a claimed approval back, unless another item opened for the location meanwhile", async () => {
    const items = postgresDriftItemStore(await helpers(OTHER, "Org B"));
    const item = { tenantSlug: OTHER, locationId: "9876543210", planId: "a".repeat(64), changes: [], openedAt: NOW };
    const first = await items.open(item);
    expect(await items.decide(first.id, OTHER, "approved", NOW)).toBe(true);
    await items.reopen(first.id, OTHER);
    expect(await items.openItem(first.id, OTHER)).toMatchObject({ id: first.id });
    await items.decide(first.id, OTHER, "approved", NOW);
    const second = await items.open(item);
    await items.reopen(first.id, OTHER);
    expect((await items.openFor(OTHER, item.locationId))!.id).toBe(second.id);
  });

  // Last: it drops the table the tests above use.
  it("says when the table is not there, where the list reads empty", async () => {
    const s = stack();
    const attempts = postgresProfileWriteAttemptStore(await helpers("gamma-plumbing", "Org C"));
    expect(await attempts.tableExists()).toBe(true);
    await s.sqlAs("postgres", "drop table profile_write_attempts;");
    // As where the migration was never applied: PostgREST's schema cache does not have the table either.
    await s.sqlAs("postgres", "notify pgrst, 'reload schema';");
    await new Promise((r) => setTimeout(r, 3_000));
    expect(await attempts.tableExists()).toBe(false);
    expect(await attempts.all()).toEqual([]);
    expect(await attempts.check("gamma-plumbing", "1")).toBe("no_table");
    expect(await attempts.read("gamma-plumbing", "1")).toBeNull();
  });
});
