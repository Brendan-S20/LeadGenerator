import { beforeAll, describe, expect, it } from "vitest";
import { requireScratchOrAnnounceSkip, useScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import type { ProspectRecord, ServedSite } from "@/app/_lib/sites/store";
import type { ProofFeed } from "@/lib/schemas/site";
import { publishOutreach } from "./outreach";
import { unpublishTenant } from "./publish";
import { dbPublishStore } from "./store";
import { builtServed, stubSource, vandenbergFacts } from "./testing";

/**
 * Migration 0039 on scratch Postgres (issue #98): the outreach branch of
 * `resolve_published_tenant` beside 0035's paid branch, the outreach publish
 * and Take offline through the real adapter, and `takedown_requests` with its
 * CHECKs, RLS and grants.
 */

const config = requireScratchOrAnnounceSkip("publish/outreach.pg.test.ts");
const stack = useScratchStack(config);
const AT = new Date("2026-10-28T19:00:00.000Z");

let clean: ProspectRecord;
let cleanServed: ServedSite;

beforeAll(async () => {
  if (!config) return;
  clean = { slug: "outreach-roofing", facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed };
  cleanServed = await builtServed("outreach-roofing", clean);
}, 60_000);

async function rejects(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("expected the database to refuse");
}

async function tenant(s: ScratchStack, slug: string, opts: { status?: string; published?: boolean; state?: string | null; live?: boolean | null; result?: string } = {}) {
  await s.sqlAs("postgres", `insert into tenants (org_id, slug, status, published_at) select id, '${slug}', '${opts.status ?? "live"}', ${opts.published === false ? "null" : "now()"} from organizations where name = 'The North';`);
  if (opts.state !== null && opts.state !== undefined) {
    await s.sqlAs(
      "postgres",
      `insert into subscriptions (tenant_id, state, tier, live) select id, '${opts.state}', 'foundation', ${opts.live === undefined ? "true" : String(opts.live)} from tenants where slug = '${slug}';`,
    );
  }
  if (opts.result) {
    await s.sqlAs("postgres", `insert into publish_events (tenant_id, action, result, actor, site_ref) select id, 'publish', '${opts.result}', 'operator:op_1', 'v1' from tenants where slug = '${slug}';`);
  }
}

async function mode(s: ScratchStack, slug: string): Promise<string | null> {
  return (await s.sql<{ r: string | null }>(`select resolve_published_tenant('${slug}') as r`))[0]?.r ?? null;
}

describe.skipIf(!config)("0039 outreach publishing on scratch Postgres", () => {
  it("serves an unbought outreach site, keeps 0035's paid branch, and serves nothing else", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "none-roofing", { result: "outreach" });
    await tenant(s, "row-none-roofing", { state: "none", live: null, result: "outreach" });
    await tenant(s, "claimed-roofing", { state: "claimed", live: null, result: "outreach" });
    await tenant(s, "canceled-roofing", { state: "canceled", result: "outreach" });
    await tenant(s, "paused-out-roofing", { status: "paused", result: "outreach" });
    await tenant(s, "unpub-out-roofing", { published: false, result: "outreach" });
    await tenant(s, "owner-pub-roofing", { result: "live" });
    await tenant(s, "never-roofing");
    await tenant(s, "paid-roofing", { state: "active", result: "live" });
    await tenant(s, "paid-out-roofing", { state: "active", result: "outreach" });
    await tenant(s, "test-out-roofing", { state: "active", live: false, result: "outreach" });
    await tenant(s, "due-roofing", { state: "past_due", result: "live" });
    // An outreach publish then an owner publish: the newest row decides.
    await tenant(s, "later-owner-roofing", { result: "outreach" });
    await s.sqlAs("postgres", `insert into publish_events (tenant_id, action, result, actor, site_ref, at) select id, 'publish', 'live', 'owner:acct', 'v2', now() + interval '1 minute' from tenants where slug = 'later-owner-roofing';`);

    for (const slug of ["none-roofing", "row-none-roofing", "claimed-roofing", "paid-roofing", "paid-out-roofing", "due-roofing"]) expect([slug, await mode(s, slug)]).toEqual([slug, "live"]);
    expect(await mode(s, "test-out-roofing")).toBe("test");
    for (const slug of ["canceled-roofing", "paused-out-roofing", "unpub-out-roofing", "owner-pub-roofing", "never-roofing", "later-owner-roofing", "nobody-roofing"]) {
      expect([slug, await mode(s, slug)]).toEqual([slug, null]);
    }
    for (const role of ["anon", "authenticated"]) expect(await rejects(() => s.sqlAs(role, `select resolve_published_tenant('none-roofing')`))).toMatch(/permission denied/);
  });

  it("publishOutreach and Take offline through the real adapter, and the rule follows on the next call", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "outreach-roofing", { status: "preview", published: false });
    const store = dbPublishStore(s.db);
    const out = await publishOutreach("outreach-roofing", "operator:op_1", { live: true, store, source: stubSource({ record: clean, served: cleanServed }), now: () => AT });
    expect(out).toEqual({ ok: true, publishedAt: AT.toISOString(), ref: "v1" });
    expect(await mode(s, "outreach-roofing")).toBe("live");
    expect(await store.latestEvent("outreach-roofing", "publish")).toMatchObject({ result: "outreach", actor: "operator:op_1", siteRef: "v1" });

    expect(await unpublishTenant("outreach-roofing", "owner_takedown_request", "operator:op_1", { store })).toBe("unpublished");
    expect((await store.state("outreach-roofing")).status).toBe("paused");
    expect(await mode(s, "outreach-roofing")).toBeNull();
    expect(await store.latestEvent("outreach-roofing", "unpublish")).toMatchObject({ result: "owner_takedown_request" });
    // Take offline wrote no subscription row.
    expect(await s.sql(`select 1 from subscriptions s join tenants t on t.id = s.tenant_id where t.slug = 'outreach-roofing'`)).toEqual([]);
  });

  it("takedown_requests: the adapter writes and closes, the CHECKs refuse, and only service_role reads", async () => {
    const s = stack();
    await s.reset();
    await tenant(s, "alpha-roofing");
    await tenant(s, "beta-roofing");
    const row = await s.db.takedownRequests.insert("alpha-roofing", { requesterName: "Pat Alpha", requesterEmail: "pat@alpha.example", relationship: "owner", message: "Please remove it.", at: AT });
    expect(row).toMatchObject({ slug: "alpha-roofing", relationship: "owner", resolvedAt: null });
    await s.db.takedownRequests.insert("beta-roofing", { requesterName: "Sam", requesterEmail: "sam@beta.example", relationship: "staff", message: null, at: new Date(AT.getTime() + 1000) });
    expect(await s.db.takedownRequests.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: AT })).toBe(1);
    expect(await s.db.takedownRequests.resolveOpenForTenant("alpha-roofing", { resolution: "taken_offline", resolvedBy: "operator:op_1", at: AT })).toBe(0);
    expect(await s.db.takedownRequests.resolveOpenForTenant("nobody-roofing", { resolution: "declined", resolvedBy: "operator:op_1", at: AT })).toBe(0);
    expect((await s.db.takedownRequests.listForOps()).map((r) => [r.slug, r.resolution])).toEqual([
      ["beta-roofing", null],
      ["alpha-roofing", "taken_offline"],
    ]);

    const ins = (cols: string) => `insert into takedown_requests (tenant_id, requester_name, requester_email, relationship) select id, ${cols} from tenants where slug = 'alpha-roofing'`;
    expect(await rejects(() => s.sqlAs("postgres", ins(`'P', 'nope', 'owner'`)))).toMatch(/check/i);
    expect(await rejects(() => s.sqlAs("postgres", ins(`'P', 'p@x.example', 'boss'`)))).toMatch(/relationship_check/);
    expect(await rejects(() => s.sqlAs("postgres", `update takedown_requests set resolved_at = now()`))).toMatch(/resolved_whole/);
    expect(await rejects(() => s.sqlAs("service_role", `delete from takedown_requests`))).toMatch(/permission denied/);
    for (const role of ["anon", "authenticated"]) expect(await rejects(() => s.sqlAs(role, `select * from takedown_requests`))).toMatch(/permission denied/);
    const rls = await s.sql<{ relrowsecurity: boolean }>(`select relrowsecurity from pg_class where relname = 'takedown_requests'`);
    expect(rls).toEqual([{ relrowsecurity: true }]);
  });
});
