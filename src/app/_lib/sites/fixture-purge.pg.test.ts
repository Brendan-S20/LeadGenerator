import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { DbError } from "@/lib/providers/db/errors";
import { FIXTURE_PURGE_ALLOWLIST, SETTLE_EXCEPTION } from "@/lib/providers/db/fixture-purge";

// Scratch Postgres: 0038, #96. The allowlisted fixture purge is a dry run by
// default and writes nothing when dry; it refuses the two kept tenants and
// any unlisted slug, aborting a whole execute that names one; it skips a
// missing slug cleanly (already_purged when tenant_purges holds its hash);
// it purges settle-roofing through its one attestation exception, past the
// append-only trigger, auditing the note; that exception holds for no other
// count, blocker or tenant, and leaves the append-only trigger enabled; and
// the bulk delete guard refuses a statement removing more than one tenant.
// Skips loudly without a cluster.

const config = requireScratchOrAnnounceSkip("sites/fixture-purge.pg.test.ts");

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const DIGEST = "0".repeat(64);
const KEEP = ["vandenberg-roofing", "brendan-test-roofing"];

async function tenant(s: ScratchStack, slug: string): Promise<void> {
  // Young (10 days), like the #96 fixtures: INV-10's purge never selects them.
  await s.sqlAs(
    "postgres",
    `insert into tenants (org_id, slug, status, created_at, purge_after)
     select id, ${q(slug)}, 'preview', now() - interval '10 days', now() + interval '80 days' from organizations where name = 'The North';
     insert into sites (tenant_id, version, plan_json, status) select id, 1, '{}'::jsonb, 'ready' from tenants where slug = ${q(slug)};
     insert into site_pages (site_id, path, title, sections)
       select s.id, p, 'T', '[]'::jsonb from sites s join tenants t on t.id = s.tenant_id, unnest(array['/', '/about']) p where t.slug = ${q(slug)};`,
  );
}

async function attestations(s: ScratchStack, slug: string, n: number): Promise<void> {
  await s.sqlAs(
    "postgres",
    `insert into fact_attestations (tenant_id, field, provenance, suggestion_shown, suggestion_match, confirmed_value_sha256, attestation_wording, actor)
     select t.id, 'phone', 'operator', false, 'no_suggestion_shown', '${DIGEST}', 'fixture', null from tenants t, generate_series(1, ${n}) where t.slug = ${q(slug)};`,
  );
}

async function claimed(s: ScratchStack, slug: string): Promise<void> {
  await s.sqlAs(
    "postgres",
    `insert into subscriptions (tenant_id, state, owner_email, claimed_at) select id, 'claimed', 'o@example.invalid', now() from tenants where slug = ${q(slug)};`,
  );
}

async function slugs(s: ScratchStack): Promise<string[]> {
  return (await s.sql<{ slug: string }>(`select slug from tenants order by slug`)).map((r) => r.slug);
}

interface Row {
  slug: string;
  outcome: string;
  reasons: string[];
}

const run = (s: ScratchStack, args: string) =>
  s.sql<Row>(`select slug, outcome, reasons from purge_allowlisted_fixtures(${args})`);

/** The #96 shape: settle with 26 attestations, alpha plain, the two keeps claimed, one stranger. */
async function seed(s: ScratchStack): Promise<void> {
  await tenant(s, "settle-roofing");
  await attestations(s, "settle-roofing", SETTLE_EXCEPTION.attestations);
  await tenant(s, "alpha-roofing");
  for (const k of KEEP) {
    await tenant(s, k);
    await claimed(s, k);
  }
  await tenant(s, "someone-real");
}

const COUNTS = `select json_object_agg(tablename, (xpath('/row/c/text()', query_to_xml(format('select count(*) as c from public.%I', tablename), false, true, '')))[1]::text::int) as counts
                  from pg_tables where schemaname = 'public'`;

describe.skipIf(!config)("scratch Postgres: 0038, purge_allowlisted_fixtures (#96)", () => {
  const stack = useScratchStack(config);

  it("is a dry run by default over the whole allowlist, lists only what it may purge, and writes nothing", async () => {
    const s = stack();
    await seed(s);
    // One of the eight already purged on north-leads: its audit row, no tenant.
    await s.sqlAs(
      "postgres",
      `insert into tenant_purges (run_id, tenant_id, slug_sha256, tenant_created_at, purge_after, retention_days, sites_deleted, pages_deleted, media_deleted)
       values (gen_random_uuid(), gen_random_uuid(), '${sha("pb-accounting")}', now(), now(), 90, 1, 6, 0);`,
    );
    const before = await s.sql(COUNTS);

    const rows = await run(s, "");
    expect(rows.map((r) => r.slug)).toEqual([...FIXTURE_PURGE_ALLOWLIST]);
    const by = Object.fromEntries(rows.map((r) => [r.slug, r]));
    expect(by["settle-roofing"]).toEqual({ slug: "settle-roofing", outcome: "would_purge", reasons: ["exception:fact_attestations:26"] });
    expect(by["alpha-roofing"]).toEqual({ slug: "alpha-roofing", outcome: "would_purge", reasons: [] });
    expect(by["pb-accounting"]).toEqual({ slug: "pb-accounting", outcome: "absent", reasons: ["already_purged"] });
    expect(by["pb-held-law"]).toEqual({ slug: "pb-held-law", outcome: "absent", reasons: ["not_found"] });
    expect(rows.filter((r) => r.outcome === "would_purge").map((r) => r.slug).sort()).toEqual(["alpha-roofing", "settle-roofing"]);
    expect(rows.some((r) => KEEP.includes(r.slug) || r.slug === "someone-real")).toBe(false);

    expect(await s.sql(COUNTS)).toEqual(before);
  });

  it("refuses the two kept tenants and an unknown slug in a dry run, by name", async () => {
    const s = stack();
    await seed(s);
    const rows = await run(s, `p_slugs => array['vandenberg-roofing','brendan-test-roofing','someone-real','alpha-roofing']`);
    expect(rows).toEqual([
      { slug: "vandenberg-roofing", outcome: "refused", reasons: ["keep"] },
      { slug: "brendan-test-roofing", outcome: "refused", reasons: ["keep"] },
      { slug: "someone-real", outcome: "refused", reasons: ["not_allowlisted"] },
      { slug: "alpha-roofing", outcome: "would_purge", reasons: [] },
    ]);
  });

  it("an execute naming a kept or unknown slug is refused whole: nothing at all is deleted", async () => {
    const s = stack();
    await seed(s);
    const before = await s.sql(COUNTS);
    for (const bad of ["vandenberg-roofing", "brendan-test-roofing", "someone-real"]) {
      await expect(
        s.sqlAs("service_role", `select * from purge_allowlisted_fixtures(true, array['alpha-roofing', ${q(bad)}]);`),
      ).rejects.toThrow(/kept or not on the #96 allowlist; nothing was deleted/);
    }
    expect(await s.sql(COUNTS)).toEqual(before);
    expect(await slugs(s)).toEqual(["alpha-roofing", "brendan-test-roofing", "settle-roofing", "someone-real", "vandenberg-roofing"]);
  });

  it("execute, as the service role, purges the allowlisted tenants, settle through its exception, audits each, and keeps the rest", async () => {
    const s = stack();
    await seed(s);
    await s.sqlAs("service_role", `select * from purge_allowlisted_fixtures(p_execute => true);`);

    expect(await slugs(s)).toEqual(["brendan-test-roofing", "someone-real", "vandenberg-roofing"]);
    expect(await s.sql(`select count(*)::int as n from fact_attestations`)).toEqual([{ n: 0 }]);
    expect(await s.sql(`select count(*)::int as n from sites s join tenants t on t.id = s.tenant_id`)).toEqual([{ n: 3 }]);
    expect(await s.sql(`select count(*)::int as n from subscriptions`)).toEqual([{ n: 2 }]);

    const audit = await s.sql<Record<string, unknown>>(
      `select slug_sha256, retention_days, sites_deleted, pages_deleted, media_deleted, purge_path, attestations_deleted, note
         from tenant_purges order by attestations_deleted`,
    );
    expect(audit).toEqual([
      {
        slug_sha256: sha("alpha-roofing"),
        retention_days: 90,
        sites_deleted: 1,
        pages_deleted: 2,
        media_deleted: 0,
        purge_path: "fixture_allowlist",
        attestations_deleted: 0,
        note: "fixture allowlist purge for #96",
      },
      {
        slug_sha256: sha("settle-roofing"),
        retention_days: 90,
        sites_deleted: 1,
        pages_deleted: 2,
        media_deleted: 0,
        purge_path: "fixture_allowlist",
        attestations_deleted: 26,
        note: "fixture cleanup for #96 settle-roofing exception",
      },
    ]);
    expect(await s.sql(`select count(distinct run_id)::int as n from tenant_purges`)).toEqual([{ n: 1 }]);

    // Re-running is a clean no-op: both now absent, already_purged, nothing written.
    const again = await run(s, `true, array['alpha-roofing','settle-roofing']`);
    expect(again).toEqual([
      { slug: "alpha-roofing", outcome: "absent", reasons: ["already_purged"] },
      { slug: "settle-roofing", outcome: "absent", reasons: ["already_purged"] },
    ]);
    expect(await s.sql(`select count(*)::int as n from tenant_purges`)).toEqual([{ n: 2 }]);
  });

  it("the settle path: attestations stay append-only before and after, and the trigger is enabled again", async () => {
    const s = stack();
    await seed(s);
    const plain = `delete from fact_attestations where tenant_id = (select id from tenants where slug = 'settle-roofing');`;
    await expect(s.sqlAs("postgres", plain)).rejects.toThrow(/append-only table fact_attestations/);
    await expect(s.sqlAs("service_role", plain)).rejects.toThrow(/append-only table fact_attestations/);
    await expect(s.sqlAs("service_role", `delete from tenants where slug = 'settle-roofing';`)).rejects.toThrow(/tenant_purge_guard.*fact_attestations/);

    const rows = await s.sql<Row>(`select slug, outcome, reasons from purge_allowlisted_fixtures(true, array['settle-roofing'])`);
    expect(rows).toEqual([{ slug: "settle-roofing", outcome: "purged", reasons: ["exception:fact_attestations:26"] }]);

    expect(
      await s.sql(`select tgenabled from pg_trigger where tgrelid = 'fact_attestations'::regclass and tgname = 'fact_attestations_append_only'`),
    ).toEqual([{ tgenabled: "O" }]);
    await tenant(s, "other");
    await attestations(s, "other", 1);
    await expect(
      s.sqlAs("postgres", `delete from fact_attestations where tenant_id = (select id from tenants where slug = 'other');`),
    ).rejects.toThrow(/append-only table fact_attestations/);
  });

  it("the exception holds for no other count, no other blocker and no other tenant", async () => {
    const s = stack();
    // settle with 27 attestations: skipped, count named.
    await tenant(s, "settle-roofing");
    await attestations(s, "settle-roofing", 27);
    // alpha with attestations: an allowlisted tenant, but not the exception.
    await tenant(s, "alpha-roofing");
    await attestations(s, "alpha-roofing", 26);
    // pb-claim-open with a claim as well as nothing else.
    await tenant(s, "pb-claim-open");
    await claimed(s, "pb-claim-open");

    const rows = await run(s, `true, array['settle-roofing','alpha-roofing','pb-claim-open']`);
    expect(rows).toEqual([
      { slug: "settle-roofing", outcome: "skipped", reasons: ["fact_attestations", "exception_count_mismatch:27"] },
      { slug: "alpha-roofing", outcome: "skipped", reasons: ["fact_attestations"] },
      { slug: "pb-claim-open", outcome: "skipped", reasons: ["subscription:claimed", "claim"] },
    ]);
    expect(await slugs(s)).toEqual(["alpha-roofing", "pb-claim-open", "settle-roofing"]);
    expect(await s.sql(`select count(*)::int as n from fact_attestations`)).toEqual([{ n: 53 }]);
    expect(await s.sql(`select count(*)::int as n from tenant_purges`)).toEqual([{ n: 0 }]);
  });

  it("settle with attestations and a second blocker is skipped, attestations untouched", async () => {
    const s = stack();
    await tenant(s, "settle-roofing");
    await attestations(s, "settle-roofing", 26);
    await claimed(s, "settle-roofing");
    const rows = await run(s, `true, array['settle-roofing']`);
    expect(rows).toEqual([{ slug: "settle-roofing", outcome: "skipped", reasons: ["subscription:claimed", "claim", "fact_attestations"] }]);
    expect(await s.sql(`select count(*)::int as n from fact_attestations`)).toEqual([{ n: 26 }]);
  });

  it("refuses a null execute flag and an empty slug list; gives the API roles nothing", async () => {
    const s = stack();
    await expect(s.sqlAs("service_role", `select * from purge_allowlisted_fixtures(null);`)).rejects.toThrow(/never null/);
    await expect(s.sqlAs("service_role", `select * from purge_allowlisted_fixtures(false, '{}');`)).rejects.toThrow(/no slugs given/);
    for (const role of ["anon", "authenticated"]) {
      await expect(s.sqlAs(role, `select * from purge_allowlisted_fixtures();`)).rejects.toThrow(/permission denied/);
    }
  });

  it("the real adapter: a dry run by GET and an execute by POST, through PostgREST, parsed", async () => {
    const s = stack();
    await seed(s);
    const dry = await s.db.fixturePurge.run({ slugs: ["settle-roofing", "alpha-roofing", "pb-held-law"] });
    expect(dry.map((r) => [r.slug, r.outcome, r.reasons])).toEqual([
      ["settle-roofing", "would_purge", ["exception:fact_attestations:26"]],
      ["alpha-roofing", "would_purge", []],
      ["pb-held-law", "absent", ["not_found"]],
    ]);
    expect(await slugs(s)).toContain("settle-roofing");

    const kept = await s.db.fixturePurge.run({ execute: true, slugs: ["vandenberg-roofing"] }).then(
      () => "resolved",
      (e: unknown) => (e instanceof DbError ? "refused" : "other"),
    );
    expect(kept).toBe("refused");
    expect(await slugs(s)).toContain("vandenberg-roofing");

    const done = await s.db.fixturePurge.run({ execute: true });
    expect(done.filter((r) => r.outcome === "purged").map((r) => r.slug)).toEqual(["alpha-roofing", "settle-roofing"]);
    expect(await slugs(s)).toEqual(["brendan-test-roofing", "someone-real", "vandenberg-roofing"]);
  });
});

describe.skipIf(!config)("scratch Postgres: 0038, the bulk delete guard (#96)", () => {
  const stack = useScratchStack(config);

  it("refuses one statement deleting more than one tenant, for the owner and the service role; one at a time still works", async () => {
    const s = stack();
    await tenant(s, "a-one");
    await tenant(s, "a-two");
    for (const role of ["postgres", "service_role"]) {
      await expect(s.sqlAs(role, `delete from tenants where status = 'preview';`)).rejects.toThrow(/tenants_bulk_delete_guard.*deleted 2/);
      await expect(s.sqlAs(role, `delete from tenants;`)).rejects.toThrow(/tenants_bulk_delete_guard/);
    }
    expect(await slugs(s)).toEqual(["a-one", "a-two"]);
    await s.sqlAs("service_role", `delete from tenants where slug = 'a-one';`);
    expect(await slugs(s)).toEqual(["a-two"]);
  });

  it("an organization delete cascading into several tenants is refused", async () => {
    const s = stack();
    await tenant(s, "a-one");
    await tenant(s, "a-two");
    await expect(s.sqlAs("postgres", `delete from organizations where name = 'The North';`)).rejects.toThrow(/tenants_bulk_delete_guard|foreign key/);
    expect(await slugs(s)).toEqual(["a-one", "a-two"]);
  });

  it("0019's purge still runs one tenant per statement, and its new rows record the inv10 path by default", async () => {
    const s = stack();
    for (const slug of ["old-one", "old-two"]) {
      await s.sqlAs(
        "postgres",
        `insert into tenants (org_id, slug, status, created_at, purge_after)
         select id, ${q(slug)}, 'preview', now() - interval '120 days', now() - interval '30 days' from organizations where name = 'The North';`,
      );
    }
    await s.sqlAs("service_role", `select * from purge_unclaimed_previews(p_execute => true);`);
    expect(await slugs(s)).toEqual([]);
    expect(await s.sql(`select purge_path, attestations_deleted, note from tenant_purges`)).toEqual([
      { purge_path: "inv10", attestations_deleted: 0, note: null },
      { purge_path: "inv10", attestations_deleted: 0, note: null },
    ]);
  });
});
