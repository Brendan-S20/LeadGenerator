import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeDb, type FakeDb } from "@/lib/providers/db";
import { BusinessFacts, type ProofFeed } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { setStoreDbForTests } from "@/app/_lib/data-backend";
import {
  beginGeneration,
  isGenerating,
  listProspectSlugs,
  loadProspect,
  loadProspectVertical,
  readFailure,
  readStoredSite,
  saveProspect,
  writeFailure,
  writeStoredSite,
  type GenerationRecord,
} from "./store";

// The postgres backend's suite, against the in-memory fake (ADR-0017). Pinned
// before any store module loads; the files backend's suite is store.test.ts,
// and the same backend against a real scratch Postgres is store.pg.test.ts.
const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "postgres";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
  setStoreDbForTests(null);
});

const FIXTURE = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(FIXTURE, "facts.json"), "utf8")) as unknown);
const proof = parseFixtureProof(readFileSync(join(FIXTURE, "proof.json"), "utf8"), "proof.json");

let db: FakeDb;

beforeEach(() => {
  db = fakeDb();
  setStoreDbForTests(db);
});

const generation: GenerationRecord = {
  channel: "fixture-replay",
  costUsd: 0.0412,
  ms: 3,
  startedAt: "2026-09-21T00:00:00.000Z",
  finishedAt: "2026-09-21T00:00:00.010Z",
  qa: { passed: true, metrics: { words: 100, readingGrade: 6, sections: 4 }, findings: [] },
};

describe("prospect store, postgres: the prospect is a tenants row (ADR-0014)", () => {
  it("returns null for a slug with no row", async () => {
    expect(await loadProspect("nobody")).toBeNull();
  });

  it("round trips facts, proof and seed through tenants", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof, seed: "another-identity" });
    const record = await loadProspect("vandenberg-roofing");
    expect(record).toEqual({ slug: "vandenberg-roofing", facts, proof, seed: "another-identity" });

    const row = await db.tenants.getBySlug("vandenberg-roofing");
    expect(row?.status).toBe("preview");
    expect(row?.businessName).toBe(facts.displayName);
    expect(row?.city).toBe(facts.city ?? null);
    // The scraper bridge is never written by the store.
    expect(row?.leadId).toBeNull();
  });

  it("loads with no proof and no seed when neither was recorded", async () => {
    await saveProspect({ slug: "bare-roofing", facts });
    expect(await loadProspect("bare-roofing")).toEqual({ slug: "bare-roofing", facts, proof: undefined });
  });

  it("re-saving overwrites the prospect-stage fields and nothing else", async () => {
    await saveProspect({ slug: "vandenberg-roofing", facts, proof, seed: "one" });
    await db.tenants.updateLifecycle("vandenberg-roofing", { status: "live", ownerEmail: "owner@example.com" });
    await saveProspect({ slug: "vandenberg-roofing", facts: { ...facts, displayName: "Vandenberg Roofing Co" } });

    const record = await loadProspect("vandenberg-roofing");
    expect(record?.facts.displayName).toBe("Vandenberg Roofing Co");
    expect(record?.proof).toBeUndefined();
    expect(record?.seed).toBeUndefined();
    const row = await db.tenants.getBySlug("vandenberg-roofing");
    expect(row?.status).toBe("live");
    expect(row?.ownerEmail).toBe("owner@example.com");
    expect(db.counts().tenants).toBe(1);
  });

  it("owns new tenants by The North's organization, looked up by name, never a fixed uuid", async () => {
    const custom = fakeDb({ seed: { organizations: [{ id: "0b6f9a39-6f8e-4d61-9d35-0c7c2a1d4e11", name: "The North" }] } });
    setStoreDbForTests(custom);
    await saveProspect({ slug: "vandenberg-roofing", facts });
    expect((await custom.tenants.getBySlug("vandenberg-roofing"))?.orgId).toBe("0b6f9a39-6f8e-4d61-9d35-0c7c2a1d4e11");
  });

  it("refuses to create a tenant when The North's organization is missing", async () => {
    setStoreDbForTests(fakeDb({ seed: { organizations: [{ name: "Someone Else" }] } }));
    await expect(saveProspect({ slug: "vandenberg-roofing", facts })).rejects.toThrow(/The North/);
  });

  it("a tenants row with no preview facts is a slug, not a record", async () => {
    await db.tenants.insert({ orgId: (await db.organizations.getIdByName("The North"))!, slug: "crawl-only" });
    expect(await loadProspect("crawl-only")).toBeNull();
  });

  it("throws on facts that fail the schema rather than reporting no record", async () => {
    await saveProspect({ slug: "broken-record", facts });
    await db.tenants.updatePreview("broken-record", { previewFacts: { displayName: "Missing everything else" } });
    await expect(loadProspect("broken-record")).rejects.toThrow();
  });

  it("refuses live Business Profile content in the proof feed, on write", async () => {
    const live = { ...proof, aggregateProvenance: "gbp_live" } as unknown as ProofFeed;
    await expect(saveProspect({ slug: "vandenberg-roofing", facts, proof: live })).rejects.toThrow();
    expect(await loadProspect("vandenberg-roofing")).toBeNull();
  });

  it("lists every tenant slug for the console and reads the recorded vertical", async () => {
    await saveProspect({ slug: "b-roofing", facts });
    await saveProspect({ slug: "a-roofing", facts });
    await db.tenants.updatePreview("a-roofing", { vertical: "roofing" });
    expect(await listProspectSlugs()).toEqual(["a-roofing", "b-roofing"]);
    expect(await loadProspectVertical("a-roofing")).toBe("roofing");
    expect(await loadProspectVertical("b-roofing")).toBeNull();
  });
});

describe("site store, postgres: sites and site_pages", () => {
  beforeEach(async () => {
    await saveProspect({ slug: "acme-roofing", facts });
  });

  it("reports no stored site until one is written", async () => {
    expect(await readStoredSite("acme-roofing")).toBeNull();
    expect(await readFailure("acme-roofing")).toBeNull();
    expect(await isGenerating("acme-roofing")).toBe(false);
  });

  it("round trips a generation record and serves the pages byte for byte", async () => {
    const pages = {
      "/": "<!doctype html><html><head><title>Acme Roofing</title></head><body>home</body></html>",
      "/about": "<html>about, no title element</html>",
    };
    await writeStoredSite("acme-roofing", { pages, generation });
    const stored = await readStoredSite("acme-roofing");
    expect(stored?.pages).toEqual(pages);
    expect(stored?.generation).toEqual(generation);
  });

  it("never replaces a served site: writeStoredSite is insert if absent", async () => {
    await writeStoredSite("acme-roofing", { pages: { "/": "<html>first</html>" }, generation });
    await writeStoredSite("acme-roofing", {
      pages: { "/": "<html>second</html>" },
      generation: { ...generation, channel: "a-later-writer" },
    });
    const stored = await readStoredSite("acme-roofing");
    expect(stored?.pages).toEqual({ "/": "<html>first</html>" });
    expect(stored?.generation.channel).toBe("fixture-replay");
  });

  it("round trips a failure record, with and without the QA findings", async () => {
    const crash = { error: "boom", at: "2026-09-21T00:00:00.000Z" };
    await writeFailure("acme-roofing", crash);
    expect(await readFailure("acme-roofing")).toEqual(crash);

    await saveProspect({ slug: "gate-roofing", facts });
    const gated = { error: "QA gate failed: 1 blocker.", at: "2026-09-21T00:00:01.000Z", qa: { findings: [] } };
    await writeFailure("gate-roofing", gated);
    expect(await readFailure("gate-roofing")).toEqual(gated);
  });

  it("records generating as a sites status, then settles that same row", async () => {
    await beginGeneration("acme-roofing", { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" });
    expect(await isGenerating("acme-roofing")).toBe(true);
    expect(await readStoredSite("acme-roofing")).toBeNull();

    await writeStoredSite("acme-roofing", { pages: { "/": "<html>done</html>" }, generation });
    expect(await isGenerating("acme-roofing")).toBe(false);
    expect((await readStoredSite("acme-roofing"))?.pages).toEqual({ "/": "<html>done</html>" });
    // One row: the begun row was completed, not left generating beside a second.
    expect(db.counts().sites).toBe(1);
  });

  it("a failed generation settles its generating row as failed", async () => {
    await beginGeneration("acme-roofing", { channel: "configured", startedAt: "2026-09-21T00:00:00.000Z" });
    await writeFailure("acme-roofing", { error: "simulated outage", at: "2026-09-21T00:00:02.000Z" });
    expect(await isGenerating("acme-roofing")).toBe(false);
    expect((await readFailure("acme-roofing"))?.error).toBe("simulated outage");
    expect(db.counts().sites).toBe(1);
  });

  it("refuses to write a site for a slug with no tenants row", async () => {
    await expect(writeStoredSite("nobody-here", { pages: { "/": "<html></html>" }, generation })).rejects.toThrow();
  });
});
