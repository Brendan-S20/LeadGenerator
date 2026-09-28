/**
 * The real `postgresDb().previewPurge` against 0019's
 * `purge_unclaimed_previews` on scratch Postgres, through PostgREST 12 (sprint
 * 2026-09-28-jj). Proves over the wire: a dry run (the default) changes
 * nothing, not a row and not an audit row; an execute purges an expired,
 * unclaimed preview, audits it by slug hash, and skips a protected tenant by
 * name; and a tenant that becomes protected while the run waits on its row
 * lock is refused by `tenants_purge_guard` at delete time and comes back as a
 * `failed` row with `sqlstate:P0001`, never as `purged`, and the app's own
 * `runPreviewPurge` counts it failed. Skips loudly without a cluster.
 */

import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { runPreviewPurge } from "@/app/_lib/sites/purge";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchConfig, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";

const config = requireScratchOrAnnounceSkip("providers/db/preview-purge.pg.test.ts");

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;

/** An expired, unclaimed preview past the 90-day floor, unless told otherwise. */
async function tenant(s: ScratchStack, slug: string, o: { ageDays?: number; purgeInDays?: number; ownerEmail?: string } = {}): Promise<void> {
  await s.sqlAs(
    "postgres",
    `insert into tenants (org_id, slug, status, created_at, purge_after, owner_email)
     select id, ${q(slug)}, 'preview', now() - interval '${o.ageDays ?? 120} days', now() + interval '${o.purgeInDays ?? -30} days',
            ${o.ownerEmail ? q(o.ownerEmail) : "null"}
       from organizations where name = 'The North';`,
  );
}

async function exists(s: ScratchStack, slug: string): Promise<boolean> {
  const rows = await s.sql<{ n: number }>(`select count(*)::int as n from tenants where slug = ${q(slug)}`);
  return rows[0]!.n === 1;
}

/** Every row of every table the purge could touch, as one digest. */
async function digest(s: ScratchStack): Promise<string> {
  const rows = await s.sql<{ d: string }>(
    `select md5(coalesce((select string_agg(t::text, '|' order by t.id) from tenants t), '') || '#' ||
                coalesce((select string_agg(x::text, '|' order by x.tenant_id) from subscriptions x), '') || '#' ||
                coalesce((select string_agg(p::text, '|' order by p.id) from tenant_purges p), '')) as d`,
  );
  return rows[0]!.d;
}

function databaseUrl(c: ScratchConfig, database: string): string {
  const url = new URL(c.adminUrl);
  url.pathname = `/${database}`;
  return url.toString();
}

describe.skipIf(!config)("Db.previewPurge on scratch Postgres with 0019", () => {
  const stack = useScratchStack(config);

  it("a dry run, the default, answers would_purge and skipped and changes nothing", async () => {
    const s = stack();
    await tenant(s, "old-prospect");
    await tenant(s, "owned-prospect", { ownerEmail: "owner@private.example" });
    await tenant(s, "too-young", { ageDays: 30 });
    await tenant(s, "not-expired", { purgeInDays: 10 });
    const before = await digest(s);

    const rows = await s.db.previewPurge.run();
    expect(rows.map((r) => [r.slug, r.outcome, r.reasons]).sort()).toEqual([
      ["old-prospect", "would_purge", []],
      ["owned-prospect", "skipped", ["owner"]],
    ]);
    // An explicit false and a non-boolean are dry runs too.
    await s.db.previewPurge.run({ execute: false, limit: 500 });
    await s.db.previewPurge.run({ execute: "true" as unknown as boolean, limit: 5 });

    expect(await digest(s)).toBe(before);
    expect(await s.sql("select count(*)::int as n from tenant_purges")).toEqual([{ n: 0 }]);
    for (const slug of ["old-prospect", "owned-prospect", "too-young", "not-expired"]) expect(await exists(s, slug), slug).toBe(true);
  });

  it("the limit reaches the function: one candidate, the earliest purge date", async () => {
    const s = stack();
    await tenant(s, "first", { purgeInDays: -60 });
    await tenant(s, "second", { purgeInDays: -30 });
    expect((await s.db.previewPurge.run({ limit: 1 })).map((r) => r.slug)).toEqual(["first"]);
  });

  it("execute purges the unprotected preview, audits it by slug hash, and skips the protected one by name", async () => {
    const s = stack();
    await tenant(s, "old-prospect");
    await tenant(s, "owned-prospect", { ownerEmail: "owner@private.example" });

    const rows = await s.db.previewPurge.run({ execute: true, limit: 25 });
    expect(rows.map((r) => [r.slug, r.outcome, r.reasons]).sort()).toEqual([
      ["old-prospect", "purged", []],
      ["owned-prospect", "skipped", ["owner"]],
    ]);
    expect(await exists(s, "old-prospect")).toBe(false);
    expect(await exists(s, "owned-prospect")).toBe(true);
    expect(await s.sql("select slug_sha256 = encode(sha256('old-prospect'::bytea), 'hex') as hashed from tenant_purges")).toEqual([{ hashed: true }]);
  });

  it("a tenant that becomes protected while the run waits is refused by the trigger and comes back failed, never purged", async () => {
    const s = stack();
    await tenant(s, "raced");
    const url = databaseUrl(config!, s.database);

    // Session B takes the row lock and makes the tenant protected, then holds
    // the lock. The run's blocker check reads the committed row (no owner)
    // and passes; its FOR UPDATE waits on B; B commits; the delete's trigger
    // re-reads the blockers, sees the owner, and raises.
    const holder = spawn("psql", ["-X", "-q", "-v", "ON_ERROR_STOP=1", url], { stdio: ["pipe", "ignore", "pipe"] });
    let holderErr = "";
    holder.stderr.on("data", (c: Buffer) => (holderErr += c.toString()));
    const holderDone = new Promise<number>((resolve) => holder.on("close", (code) => resolve(code ?? -1)));
    holder.stdin.end(
      "begin;\nupdate tenants set owner_email = 'owner@raced.example' where slug = 'raced';\nselect pg_sleep(2);\ncommit;\n",
    );
    for (let i = 0; ; i += 1) {
      const waiting = await s.sql<{ n: number }>(
        "select count(*)::int as n from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid() and state = 'active' and query like '%pg_sleep(2)%'",
      );
      if (waiting[0]!.n === 1) break;
      if (i > 100) throw new Error("the lock holder never started");
      await new Promise((r) => setTimeout(r, 20));
    }

    const report = await runPreviewPurge({ execute: true, limit: 5 }, { backend: "postgres", db: () => s.db });
    expect(await holderDone, holderErr).toBe(0);

    expect(report.mode).toBe("execute");
    expect(report.rows).toEqual([{ slug: "raced", purgeAfter: expect.any(String) as string, outcome: "failed", reasons: ["sqlstate:P0001"] }]);
    expect(report.counts).toEqual({ would_purge: 0, purged: 0, skipped: 0, failed: 1 });
    expect(await exists(s, "raced")).toBe(true);
    expect(await s.sql("select count(*)::int as n from tenant_purges")).toEqual([{ n: 0 }]);
    // And the next run sees why.
    expect((await s.db.previewPurge.run()).map((r) => [r.slug, r.outcome, r.reasons])).toEqual([["raced", "skipped", ["owner"]]]);
  });
});
