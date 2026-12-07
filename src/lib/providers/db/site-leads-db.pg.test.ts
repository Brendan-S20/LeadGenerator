/**
 * The real `postgresDb().siteLeads` against migration 0025 on scratch
 * Postgres, through PostgREST 12. The shared contract runs here and over the
 * fake in `site-leads-fake.test.ts`; the cases below are the ones only the
 * database can prove: what a row holds as written, that a replayed insert
 * stores one row, and that service_role's grants are enough for every method.
 * Skips loudly without a cluster.
 */

import { beforeAll, describe, expect, it } from "vitest";
import { DbError } from "./errors";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { silentDbLogger } from "./log";
import { postgresDb } from "./postgres";
import { lead, siteLeadsContract } from "./site-leads-contract";
import type { Db } from "./types";

const config = requireScratchOrAnnounceSkip("providers/db/site-leads-db.pg.test.ts");

/**
 * The real adapter over the same PostgREST, where the first request matching
 * `lose` is forwarded (so it lands) and its answer replaced by a 503, the way
 * a gateway loses one; the client's own retry then replays it.
 */
function losingDb(s: ScratchStack, lose: (method: string, path: string) => boolean): Db {
  let lost = false;
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const response = await fetch(input, init);
    if (!lost && lose((init?.method ?? "GET").toUpperCase(), url.pathname)) {
      lost = true;
      return new Response(JSON.stringify({ message: "upstream" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    return response;
  }) as typeof fetch;
  return postgresDb({ env: s.restEnv, logger: silentDbLogger, fetchImpl, maxAttempts: 2, sleep: async () => {} });
}

async function seed(db: Db, slugs: readonly string[]): Promise<void> {
  const orgId = (await db.organizations.getIdByName("The North")) as string;
  for (const slug of slugs) await db.tenants.insert({ orgId, slug });
}

describe.skipIf(!config)("siteLeads on scratch Postgres with 0025", () => {
  const stack = useScratchStack(config);

  siteLeadsContract({
    db: () => stack().db,
    seed,
    async setState(_db, slug, receivedAt, state) {
      const sets = [state.notRequest ? "not_request_at = now()" : null, state.notified ? "notified_at = now()" : null].filter(Boolean).join(", ");
      await stack().sqlAs(
        "postgres",
        `update site_leads set ${sets} where tenant_id = (select id from tenants where slug = '${slug}') and received_at = '${receivedAt.toISOString()}'::timestamptz;`,
      );
    },
  });

  it("a row holds the request as written, purge_after exactly 180 days on, and no state", async () => {
    const db = stack().db;
    await seed(db, ["tenant-alpha"]);
    await db.siteLeads.insert(
      "tenant-alpha",
      lead({ email: "ana@example.com", message: "Roof leaks.", extra: { town_or_zip: "49503" }, pack: "trades_emergency" }),
    );
    const rows = await stack().sql<Record<string, unknown>>(
      `select l.name, l.phone, l.email, l.message, l.extra, l.pack, l.form_version, l.notified_at, l.notify_attempts, l.owner_seen_at, l.not_request_at,
              l.received_at = '2026-10-01T12:00:00Z'::timestamptz as received_ok,
              l.purge_after = l.received_at + interval '180 days' as purge_ok,
              t.slug
         from site_leads l join tenants t on t.id = l.tenant_id`,
    );
    expect(rows).toEqual([
      {
        name: "Ana",
        phone: "6165550142",
        email: "ana@example.com",
        message: "Roof leaks.",
        extra: { town_or_zip: "49503" },
        pack: "trades_emergency",
        form_version: "a".repeat(64),
        notified_at: null,
        notify_attempts: 0,
        owner_seen_at: null,
        not_request_at: null,
        received_ok: true,
        purge_ok: true,
        slug: "tenant-alpha",
      },
    ]);
  });

  it("a replayed insert stores one row, and a replayed attempt counts once", async () => {
    await seed(stack().db, ["tenant-alpha"]);
    const inserting = losingDb(stack(), (method, path) => method === "POST" && path.endsWith("/site_leads"));
    const id = await inserting.siteLeads.insertReturningId("tenant-alpha", lead());
    expect(await stack().sql("select id from site_leads")).toEqual([{ id }]);

    const attempting = losingDb(stack(), (method, path) => method === "PATCH" && path.endsWith("/site_leads"));
    expect(await attempting.siteLeads.recordAttempt("tenant-alpha", id, false, new Date("2026-10-01T12:00:05Z"))).toBe(true);
    expect(await stack().sql("select notify_attempts, notified_at from site_leads")).toEqual([{ notify_attempts: 1, notified_at: null }]);
  });

  it("an attempt moves only notified_at and notify_attempts", async () => {
    const db = stack().db;
    await seed(db, ["tenant-alpha"]);
    const id = await db.siteLeads.insertReturningId("tenant-alpha", lead({ message: "Roof leaks." }));
    const cols = "name, phone, email, message, extra, pack, form_version, received_at, purge_after, owner_seen_at, not_request_at";
    const before = await stack().sql(`select ${cols} from site_leads`);
    await db.siteLeads.recordAttempt("tenant-alpha", id, true, new Date("2026-10-01T12:00:05Z"));
    expect(await stack().sql(`select ${cols} from site_leads`)).toEqual(before);
    expect(await stack().sql("select notify_attempts, notified_at = '2026-10-01T12:00:05Z'::timestamptz as stamped from site_leads")).toEqual([
      { notify_attempts: 1, stamped: true },
    ]);
  });

  it("purge_after is never moved later, even past the adapter's own filter: 0025's trigger refuses it", async () => {
    const db = stack().db;
    await seed(db, ["tenant-alpha"]);
    await db.siteLeads.insert("tenant-alpha", lead());
    await db.siteLeads.shortenRetention("tenant-alpha", new Date("2026-11-01T00:00:00Z"));
    await expect(stack().sqlAs("service_role", "update site_leads set purge_after = '2026-12-01T00:00:00Z';")).rejects.toThrow(/only move earlier/);
    expect(await stack().sql("select purge_after = '2026-11-01T00:00:00Z'::timestamptz as same from site_leads")).toEqual([{ same: true }]);
  });
});

describe.skipIf(!config)("before 0025 is live: every siteLeads method fails, and nothing else in Db changes", () => {
  const stack = useScratchStack(config);

  beforeAll(async () => {
    // 0063's foreign key onto site_leads, then 0025's own reverse steps, then PostgREST's schema reload.
    await stack().sqlAs("postgres", "alter table site_lead_files drop constraint site_lead_files_lead_fk;\ndrop table if exists site_leads;\ndrop function if exists site_leads_guard_update();\nnotify pgrst, 'reload schema';");
    await new Promise((resolve) => setTimeout(resolve, 500));
  });

  it("each of the six methods is a DbError without the table; tenants and the rest of Db still work", async () => {
    const db = stack().db;
    await seed(db, ["tenant-alpha"]);
    const now = new Date("2026-10-02T00:00:00Z");
    const calls: Array<[string, () => Promise<unknown>]> = [
      ["insert", () => db.siteLeads.insert("tenant-alpha", lead())],
      ["countForTenant", () => db.siteLeads.countForTenant("tenant-alpha", { from: new Date(0), to: now })],
      ["countAllSince", () => db.siteLeads.countAllSince(new Date(0))],
      ["opsCounts", () => db.siteLeads.opsCounts(now)],
      ["shortenRetention", () => db.siteLeads.shortenRetention("tenant-alpha", now)],
      ["deleteExpired", () => db.siteLeads.deleteExpired(now)],
    ];
    for (const [what, call] of calls) {
      const error = await call().then(
        () => null,
        (e: unknown) => e,
      );
      expect(error, what).toBeInstanceOf(DbError);
    }
    // An unknown slug never reaches the table, so it still answers 0 without it.
    expect(await db.siteLeads.countForTenant("tenant-charlie", { from: new Date(0), to: now })).toBe(0);
    expect(await db.siteLeads.shortenRetention("tenant-charlie", now)).toBe(0);
    expect((await db.tenants.getBySlug("tenant-alpha"))?.slug).toBe("tenant-alpha");
  });
});
