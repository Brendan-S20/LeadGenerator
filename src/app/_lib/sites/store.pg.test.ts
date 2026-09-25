import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { requireScratchOrAnnounceSkip, startScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { listProspects } from "@/app/_lib/ops/prospects";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { requestSite } from "./generate";
import { factsDigest } from "./inputs";
import { inputsFromRow } from "./postgres";
import { renderFromInputs } from "./render";
import {
  beginGeneration,
  isGenerating,
  listProspectSlugs,
  loadProspect,
  readFailure,
  promoteServedSite,
  readServedSite,
  readStoredSite,
  recordPromoteFailure,
  saveProspect,
  writeFailure,
  writeStoredSite,
  type GenerationRecord,
} from "./store";

// Scratch Postgres: the prospect and site stores' postgres backend through the
// real adapter, PostgREST and the applied schema. See
// src/app/_lib/testing/scratch-postgres.ts. Skips loudly without a cluster.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});

const config = requireScratchOrAnnounceSkip("sites/store.pg.test.ts");
const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
const proof = parseFixtureProof(readFileSync(join(FIXTURE, "proof.json"), "utf8"), "proof.json");

const generation: GenerationRecord = {
  channel: "fixture-replay",
  costUsd: 0.0412,
  ms: 8123,
  startedAt: "2026-09-21T00:00:00.000Z",
  finishedAt: "2026-09-21T00:00:08.123Z",
  qa: { passed: true, metrics: { words: 640, readingGrade: 7.1, sections: 9 }, findings: [] },
};

describe.skipIf(!config)("scratch Postgres: tenants absorbs prospects, sites and site_pages (ADR-0014, ADR-0017)", () => {
  let stack: ScratchStack;

  beforeAll(async () => {
    stack = await startScratchStack(config!);
  }, 60_000);

  afterAll(async () => {
    setStoreDbForTests(null);
    await stack?.stop();
    if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
    else process.env.DATA_BACKEND = pinnedBackend;
  });

  beforeEach(async () => {
    await stack.reset();
    setStoreDbForTests(stack.db);
  });

  it("writes a prospect as a preview tenants row owned by The North and reads it back exactly", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof, seed: "another-identity" });
    expect(await loadProspect("vandenberg-roofing")).toEqual({ slug: "vandenberg-roofing", facts, proof, seed: "another-identity" });

    const [row] = await stack.sql<{ status: string; org: string; lead_id: string | null; business_name: string; purge_after: string }>(
      `select t.status::text, o.name as org, t.lead_id, t.business_name, t.purge_after
         from tenants t join organizations o on o.id = t.org_id where t.slug = 'vandenberg-roofing'`,
    );
    expect(row).toMatchObject({ status: "preview", org: "The North", lead_id: null, business_name: facts.displayName });
    // INV-10's ninety days, from the schema default.
    expect(new Date(row!.purge_after).getTime()).toBeGreaterThan(Date.now() + 89 * 86_400_000);
  });

  it("re-saving updates the prospect-stage columns in place: one row, lifecycle untouched", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof });
    await stack.sqlAs("postgres", `update tenants set status = 'live', owner_email = 'owner@example.com' where slug = 'vandenberg-roofing';`);
    await saveProspect({ slug: "vandenberg-roofing", facts: { ...facts, displayName: "Vandenberg Roofing Co" } });

    expect((await loadProspect("vandenberg-roofing"))?.facts.displayName).toBe("Vandenberg Roofing Co");
    expect((await loadProspect("vandenberg-roofing"))?.proof).toBeUndefined();
    const rows = await stack.sql<{ status: string; owner_email: string }>(`select status::text, owner_email from tenants`);
    expect(rows).toEqual([{ status: "live", owner_email: "owner@example.com" }]);
  });

  it("the database itself refuses live Business Profile content in preview_proof (0004's CHECK)", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts });
    const live = { ...proof, aggregateProvenance: "gbp_live" } as unknown as ProofFeed;
    // Past the store's own zod refusal, straight at the adapter: the CHECK holds.
    await expect(stack.db.tenants.updatePreview("vandenberg-roofing", { previewProof: live })).rejects.toThrow(
      /tenants_preview_proof_no_gbp_live|constraint/,
    );
  });

  it("round trips a generation record and byte-identical pages through sites and site_pages", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts });
    const pages = {
      "/": "<!doctype html><html><head><title>Vandenberg Roofing</title></head><body>home é ’</body></html>",
      "/services": "<html>services, no title</html>",
    };
    await writeStoredSite("vandenberg-roofing", { pages, generation });
    expect(await readStoredSite("vandenberg-roofing")).toEqual({ pages, generation });

    const stored = await stack.sql<{ path: string; title: string; version: number; status: string; gen_cost_usd: number }>(
      `select p.path, p.title, s.version, s.status, s.gen_cost_usd
         from site_pages p join sites s on s.id = p.site_id order by p.path`,
    );
    expect(stored).toEqual([
      { path: "/", title: "Vandenberg Roofing", version: 1, status: "ready", gen_cost_usd: 0.0412 },
      { path: "/services", title: "/services", version: 1, status: "ready", gen_cost_usd: 0.0412 },
    ]);
  });

  it("insert if absent: a second writer never replaces the served site", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts });
    await writeStoredSite("vandenberg-roofing", { pages: { "/": "<html>first</html>" }, generation });
    await writeStoredSite("vandenberg-roofing", { pages: { "/": "<html>second</html>" }, generation: { ...generation, channel: "late" } });
    expect((await readStoredSite("vandenberg-roofing"))?.pages).toEqual({ "/": "<html>first</html>" });
    // Exactly one ready row, and it is the first. (The adapter declines the
    // second write outright; the fake records it as superseded. Either way
    // nothing replaces what is served.)
    const ready = await stack.sql<{ version: number }>(`select version from sites where status = 'ready'`);
    expect(ready).toEqual([{ version: 1 }]);
    const pages = await stack.sql<{ rendered_html: string }>(`select rendered_html from site_pages`);
    expect(pages).toEqual([{ rendered_html: "<html>first</html>" }]);
  });

  it("records generating as a sites status and settles that row, ready or failed", async () => {
    await saveProspect({ slug: "ok-roofing", facts });
    await beginGeneration("ok-roofing", { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" });
    expect(await isGenerating("ok-roofing")).toBe(true);
    await writeStoredSite("ok-roofing", { pages: { "/": "<html>ok</html>" }, generation });
    expect(await isGenerating("ok-roofing")).toBe(false);

    await saveProspect({ slug: "bad-roofing", facts });
    await beginGeneration("bad-roofing", { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" });
    const failure = { error: "QA gate failed: 1 blocker.", at: "2026-09-21T00:00:02.000Z", qa: { findings: [] } };
    await writeFailure("bad-roofing", failure);
    expect(await readFailure("bad-roofing")).toEqual(failure);
    expect(await isGenerating("bad-roofing")).toBe(false);

    const rows = await stack.sql<{ slug: string; status: string }>(
      `select t.slug, s.status from sites s join tenants t on t.id = s.tenant_id order by t.slug`,
    );
    expect(rows).toEqual([
      { slug: "bad-roofing", status: "qa_failed" },
      { slug: "ok-roofing", status: "ready" },
    ]);
  });

  it("the ops console lists the database's prospects with their recorded state", async () => {
    await saveProspect({ slug: "a-ready", facts });
    await writeStoredSite("a-ready", { pages: { "/": "<html></html>" }, generation });
    await saveProspect({ slug: "b-generating", facts });
    await beginGeneration("b-generating", { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" });
    await saveProspect({ slug: "c-none", facts });

    expect(await listProspectSlugs()).toEqual(["a-ready", "b-generating", "c-none"]);
    const roots = { prospectsRoot: "/nonexistent", sitesRoot: "/nonexistent", subscriptionsRoot: "/nonexistent", interestRoot: "/nonexistent", outboxRoot: "/nonexistent" };
    const rows = await listProspects(roots);
    expect(rows.map((r) => [r.slug, r.generation])).toEqual([
      ["a-ready", "ready"],
      ["b-generating", "generating"],
      ["c-none", "none"],
    ]);
  });

  it("a generation stores its inputs in plan_json and each page's sections, and the jsonb round trip re-renders byte for byte", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof });
    setProviders({ models: fakeModelProvider(FIXTURE), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const outcome = await requestSite("vandenberg-roofing", { stockPort: null, timeoutMs: 20_000 });
    expect(outcome.status).toBe("ready");

    const [site] = await stack.sql<{ plan_json: { schema: number; pagePaths: string[]; factsSha256: string } }>(
      `select plan_json from sites where status = 'ready'`,
    );
    expect(site!.plan_json.schema).toBe(1);
    expect(site!.plan_json.pagePaths).toContain("/");
    const sections = await stack.sql<{ path: string; sections: { path: string } }>(`select path, sections from site_pages order by path`);
    for (const row of sections) expect(row.sections.path).toBe(row.path);

    // What the promote will read once the provider carries getServed: the
    // ready row with its pages, plus plan_json.
    const ready = await stack.db.sites.getReady("vandenberg-roofing");
    const inputs = inputsFromRow({ ...ready!, planJson: site!.plan_json });
    expect(inputs).not.toBeNull();
    const record = (await loadProspect("vandenberg-roofing"))!;
    const again = renderFromInputs(inputs!, { facts: record.facts, proof });
    for (const page of ready!.pages) expect(again[page.path]).toBe(page.renderedHtml);
    // The digest the promote checks survives jsonb's key reordering on both sides.
    expect(factsDigest(record.facts)).toBe(site!.plan_json.factsSha256);
  });

  it("the promote through the store, over the real adapter and 0013: served read, one-transaction swap, stale refusal, and a failure record that never takes the site down", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof });
    setProviders({ models: fakeModelProvider(FIXTURE), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    expect((await requestSite("vandenberg-roofing", { stockPort: null, timeoutMs: 20_000 })).status).toBe("ready");

    const served = await readServedSite("vandenberg-roofing");
    const [ready] = await stack.sql<{ id: string }>(`select id from sites where status = 'ready'`);
    expect(served!.ref).toBe(ready!.id);
    expect(served!.inputs).not.toBeNull();

    const nextPages = Object.fromEntries(Object.entries(served!.pages).map(([path, html]) => [path, html.replace("</body>", "<!-- v2 --></body>")]));
    const site = { pages: nextPages, generation: { ...served!.generation, channel: "promote" }, inputs: served!.inputs! };
    const promoted = await promoteServedSite("vandenberg-roofing", { replaces: served!.ref, site });
    expect(promoted.outcome).toBe("promoted");
    const rows = await stack.sql<{ version: number; status: string; channel: string }>(`select version, status, channel from sites order by version`);
    expect(rows.map((r) => [r.version, r.status])).toEqual([
      [1, "superseded"],
      [2, "ready"],
    ]);
    expect((await readStoredSite("vandenberg-roofing"))!.pages["/"]).toContain("<!-- v2 -->");
    expect((await readServedSite("vandenberg-roofing"))!.inputs).toEqual(served!.inputs);

    // The same replaces again is stale, and nothing changes.
    expect(await promoteServedSite("vandenberg-roofing", { replaces: served!.ref, site })).toEqual({ outcome: "stale" });
    expect(await stack.sql(`select count(*)::int as ready from sites where status = 'ready'`)).toEqual([{ ready: 1 }]);

    // A failed promote is recorded and the served site still serves.
    await recordPromoteFailure("vandenberg-roofing", { error: "Owner photo promote failed the QA gate: 1 blocker.", at: "2026-09-25T12:00:00.000Z", findings: [], mediaIds: [] });
    expect(await readFailure("vandenberg-roofing")).toBeNull();
    expect(await isGenerating("vandenberg-roofing")).toBe(false);
    const outcome = await requestSite("vandenberg-roofing", { stockPort: null });
    expect(outcome.status).toBe("ready");
    const [marked] = await stack.sql<{ status: string; channel: string }>(`select status, channel from sites where channel = 'promote_failed'`);
    expect(marked).toEqual({ status: "superseded", channel: "promote_failed" });
  });
});
