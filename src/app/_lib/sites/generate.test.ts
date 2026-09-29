import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";
import { fakeDb } from "@/lib/providers/db";
import { generateSite } from "@/lib/pipeline/run";
import type { StockLibraryPort } from "@/lib/pipeline/stock";
import { renderSite } from "@/lib/render/html";
import { derivePresentation } from "@/lib/design/derive";
import { stockLibraryPort } from "@/app/_lib/media/stock-port";
import { stockTablesFrom } from "@/app/_lib/media/stock-tables";
import { approvedLibraryPhoto } from "@/app/_lib/media/testing";
import { requestSite, type SiteOutcome } from "./generate";
import { readFailure, readStoredSite, saveProspect, type StoreRoots } from "./store";

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const VANDENBERG = join(FIXTURES, "vandenberg-roofing");
const BARE_LISTING = join(FIXTURES, "bare-listing");

let dir: string;
let roots: StoreRoots;

// Either backend, per DATA_BACKEND for the run: a fresh fake Db per test in
// postgres mode (ADR-0017). Every seed and read below goes through the store.
useStoreBackend();

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-generate-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function seedProspect(slug: string, fixture: string, opts: { proof?: boolean } = {}): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(fixture, "facts.json"), "utf8")) as unknown);
  const proofFile = join(fixture, "proof.json");
  const proof =
    opts.proof !== false && existsSync(proofFile) ? parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile) : undefined;
  await saveProspect(proof ? { slug, facts, proof } : { slug, facts }, roots);
}

/** A counting, artificially delayed wrapper around `fakeModelProvider`, so a
 * single generation's stages can be told apart from a second one and so two
 * concurrent requests have a real window to race in. */
function countingProvider(
  fixture: string,
  delayMs: number,
): { provider: ModelProvider; counts: { plan: number } } {
  const inner = fakeModelProvider(fixture);
  const counts = { plan: 0 };
  return {
    counts,
    provider: {
      async structured(args) {
        if (args.stage === "plan") counts.plan += 1;
        if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
        return inner.structured(args);
      },
    },
  };
}

function assertReady(outcome: SiteOutcome): asserts outcome is Extract<SiteOutcome, { status: "ready" }> {
  if (outcome.status !== "ready") throw new Error(`expected ready, got ${outcome.status}`);
}

describe("requestSite, no record", () => {
  it("is not_found for a slug with no prospect", async () => {
    const outcome = await requestSite("nobody", { roots });
    expect(outcome).toEqual({ status: "not_found" });
  });
});

// Every test below gets its own slug even when several share the
// `vandenberg-roofing` fixture content: `requestSite`'s single-flight map is
// keyed by slug alone and lives for the whole module (that is the point of
// it), so two tests reusing one slug in one file can race each other's
// leftover background promises. Distinct slugs make each test's in-flight
// entry its own, the same way distinct tenants never share one in production.
describe("requestSite, single-flight generation", () => {
  it("coalesces concurrent requests into one generation", async () => {
    await seedProspect("coalesce-roofing", VANDENBERG);
    const { provider, counts } = countingProvider(VANDENBERG, 30);
    setProviders({
      models: provider,
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const [a, b] = await Promise.all([
      requestSite("coalesce-roofing", { roots, timeoutMs: 5000 }),
      requestSite("coalesce-roofing", { roots, timeoutMs: 5000 }),
    ]);

    assertReady(a);
    assertReady(b);
    expect(a.pages).toEqual(b.pages);
    // The plan stage runs exactly once per `generateSite` call. Two here
    // would mean the second request started a second generation.
    expect(counts.plan).toBe(1);
    expect(a.generation.channel).toBe("configured");
    expect(a.generation.costUsd).toBe(0);
    expect(Object.keys(a.pages)).toContain("/");
  });

  it("shows the pending page when generation has not finished inside the timeout", async () => {
    await seedProspect("pending-roofing", VANDENBERG);
    const { provider } = countingProvider(VANDENBERG, 40);
    setProviders({
      models: provider,
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const outcome = await requestSite("pending-roofing", { roots, timeoutMs: 10 });
    expect(outcome.status).toBe("pending");

    // The generation that was already kicked off keeps running in the
    // background and finishes on its own; give it room (six pages plus the
    // plan, each 40ms delayed, comfortably under two seconds), then confirm
    // the site landed even though the first response never saw it.
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const stored = await readStoredSite("pending-roofing", roots);
    expect(stored).not.toBeNull();
  });
});

describe("requestSite, immutability", () => {
  it("never regenerates once a site is stored", async () => {
    await seedProspect("immutable-roofing", VANDENBERG);
    const { provider, counts } = countingProvider(VANDENBERG, 0);
    setProviders({
      models: provider,
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const first = await requestSite("immutable-roofing", { roots });
    assertReady(first);
    expect(counts.plan).toBe(1);

    // A provider that throws if it is ever called again. If the second
    // request regenerated, this test fails loudly instead of quietly passing.
    setProviders({
      models: {
        async structured() {
          throw new Error("must not be called: the site is already stored");
        },
      },
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const second = await requestSite("immutable-roofing", { roots });
    assertReady(second);
    expect(second.pages).toEqual(first.pages);
    expect(second.generation).toEqual(first.generation);
  });
});

describe("requestSite, failure path", () => {
  it("records a failure and does not retry it on a later request", async () => {
    await seedProspect("broken-provider", VANDENBERG);
    let calls = 0;
    setProviders({
      models: {
        async structured() {
          calls += 1;
          throw new Error("simulated provider outage");
        },
      },
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const first = await requestSite("broken-provider", { roots });
    expect(first.status).toBe("failed");
    if (first.status === "failed") expect(first.failure.error).toMatch(/simulated provider outage/);
    expect(calls).toBe(1);

    const stored = await readFailure("broken-provider", roots);
    expect(stored?.error).toMatch(/simulated provider outage/);

    // Bounded retry: failure.json still exists, so this must not call the
    // provider again.
    const second = await requestSite("broken-provider", { roots });
    expect(second.status).toBe("failed");
    expect(calls).toBe(1);
  });
});

describe("requestSite, QA gate discipline", () => {
  it("treats a QA-blocked generation as a failed generation and stores nothing", async () => {
    await seedProspect("bare-listing", BARE_LISTING, { proof: false });
    setProviders({
      models: fakeModelProvider(BARE_LISTING),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });

    const outcome = await requestSite("bare-listing", { roots });
    expect(outcome.status).toBe("failed");
    if (outcome.status === "failed") {
      expect(outcome.failure.error).toMatch(/QA gate failed/);
      expect(outcome.failure.qa?.findings.some((f) => f.severity === "blocker")).toBe(true);
    }
    expect(await readStoredSite("bare-listing", roots)).toBeNull();
  });
});

// ------------------------------------------------------------------ stock

function useFixtureModels(fixture: string): void {
  setProviders({
    models: fakeModelProvider(fixture),
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

/** What `runGeneration` rendered before stock existed: no siteUrl or port into the pipeline, no `stock` into the renderer. */
async function preStockSite(slug: string, seed: string): Promise<{ pages: Record<string, string>; qa: unknown }> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  const result = await generateSite(facts, { proof, surface: "preview" });
  const presentation = derivePresentation(seed, result.plan.theme, result.plan.pack);
  const pages: Record<string, string> = {};
  for (const page of result.pages) {
    pages[page.path] = renderSite({
      facts,
      plan: result.plan,
      pages: result.pages,
      activePath: page.path,
      siteUrl: `https://${slug}.customerready.app`,
      proof,
      previewBanner: true,
      presentation,
    });
  }
  return { pages, qa: { passed: result.qa.passed, metrics: result.qa.metrics, findings: result.qa.findings } };
}

async function seedWithSeed(slug: string, seed: string): Promise<void> {
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
  const proofFile = join(VANDENBERG, "proof.json");
  const proof = parseFixtureProof(readFileSync(proofFile, "utf8"), proofFile);
  await saveProspect({ slug, facts, proof, seed }, roots);
}

describe("requestSite, stock wiring (INV-29, wave 2c)", () => {
  it("no port, the backend's default, an empty library and a library that cannot be read all store byte-identical pre-stock pages", async () => {
    useFixtureModels(VANDENBERG);
    const empty = stockLibraryPort(stockTablesFrom(fakeDb()));
    const listCalls: string[] = [];
    const unreadable: StockLibraryPort = stockLibraryPort(
      {
        ...stockTablesFrom(fakeDb()),
        stockPhotos: {
          ...stockTablesFrom(fakeDb()).stockPhotos,
          listApproved: async (pack) => {
            listCalls.push(pack);
            throw Object.assign(new Error('relation "stock_photos" does not exist'), { kind: "upstream" });
          },
        },
      },
      { log: () => undefined },
    );
    const cases: [string, StockLibraryPort | null | undefined][] = [
      ["stock-none", null],
      ["stock-default", undefined],
      ["stock-empty", empty],
      ["stock-unreadable", unreadable],
    ];
    for (const [slug, stockPort] of cases) {
      await seedWithSeed(slug, "one-shared-seed");
      const outcome = await requestSite(slug, { roots, ...(stockPort !== undefined ? { stockPort } : {}) });
      assertReady(outcome);
      const expected = await preStockSite(slug, "one-shared-seed");
      // Key order is the backend's (postgres returns pages by path); the bytes per page are the claim.
      expect(Object.keys(outcome.pages).sort(), slug).toEqual(Object.keys(expected.pages).sort());
      for (const path of Object.keys(expected.pages)) expect(outcome.pages[path] === expected.pages[path], `${slug} ${path}`).toBe(true);
      expect(outcome.generation.qa, slug).toEqual(expected.qa);
      expect(JSON.stringify(outcome.pages), slug).not.toContain("/_media/");
    }
    // The unreadable library was asked, failed, and the site still generated.
    expect(listCalls).toEqual(["trades_replacement"]);
  });

  it("an approved photo for the pack places one band: the stored home page draws /_media under the tenant's media id, never the library id", async () => {
    useFixtureModels(VANDENBERG);
    const slug = "stock-placed-roofing";
    const libraryId = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
    const db = fakeDb();
    await ensureTenant(slug, db);
    const tables = stockTablesFrom(db);
    const photo = await approvedLibraryPhoto(tables, libraryId);
    await seedProspect(slug, VANDENBERG);

    const outcome = await requestSite(slug, { roots, stockPort: stockLibraryPort(tables, { env: { NODE_ENV: "production" } }) });
    assertReady(outcome);
    expect(outcome.generation.qa.passed).toBe(true);

    const [media, ...more] = await tables.stockMedia.listBySlug(slug);
    expect(more).toEqual([]);
    expect(media).toMatchObject({ slug, stockPhotoId: libraryId, reviewStatus: "approved", license: "pexels" });

    const home = outcome.pages["/"]!;
    for (const file of ["640.avif", "1280.avif", "1920.avif", "640.webp", "1280.webp", "1920.webp"]) {
      expect(home).toContain(`/_media/${media!.id}/${file}`);
    }
    // No visible credit since the INV-29 bound 6 amendment (2026-09-26); the
    // credit lives in the variants' XMP and the export credits file.
    expect(home).not.toContain("on Pexels");
    const everything = JSON.stringify(outcome.pages);
    expect(everything).not.toContain(libraryId);
    expect(everything).not.toContain("stock-photos");
    expect(everything).not.toContain("images.pexels.com");
    // One band on one page (ADR-0020 decision 1's count; the pack maps only home).
    const bands = Object.entries(outcome.pages).filter(([, html]) => html.includes("/_media/"));
    expect(bands.map(([path]) => path)).toEqual(["/"]);

    // Stored as generated: a second request serves the same bytes and places nothing new.
    const again = await requestSite(slug, { roots, stockPort: stockLibraryPort(tables, { env: { NODE_ENV: "production" } }) });
    assertReady(again);
    expect(again.pages).toEqual(outcome.pages);
    expect(await tables.stockMedia.listBySlug(slug)).toHaveLength(1);
  });
});
