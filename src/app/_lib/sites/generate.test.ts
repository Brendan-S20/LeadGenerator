import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import type { ModelProvider } from "@/lib/providers/types";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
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
