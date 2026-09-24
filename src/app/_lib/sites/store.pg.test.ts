import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import { requireScratchOrAnnounceSkip, startScratchStack, type ScratchStack } from "@/app/_lib/testing/scratch-postgres";
import { listProspects } from "@/app/_lib/ops/prospects";
import {
  beginGeneration,
  isGenerating,
  listProspectSlugs,
  loadProspect,
  readFailure,
  readStoredSite,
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
});
