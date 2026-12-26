import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";

/**
 * A stock takedown on a published site (ADR-0034): the re-dressed version is
 * published when it passes the publish gate, and is never held back for it.
 * Files backend, the real generation, publish and swap.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

// Real generation and several full renders per test: slower than the default 5s on a loaded runner.
vi.setConfig({ testTimeout: 60_000 });

// The publish gate's one rule the takedown's own gate never runs, as a switch.
const publishGate = vi.hoisted(() => ({ block: false }));
vi.mock("@/app/_lib/publish/fixture-copy", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/_lib/publish/fixture-copy")>()),
  fixtureCopyCheck: () => (publishGate.block ? { ok: false as const, rule: "fixture_copy" } : { ok: true as const }),
}));

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { overwriteSubscription } = await import("@/app/_lib/billing/store");
const { publishSite } = await import("@/app/_lib/publish/publish");
const { confirmReview } = await import("@/app/_lib/publish/review");
const { publishStore } = await import("@/app/_lib/publish/store");
const { activePlan, ownerSuppliedProof, vandenbergFacts, VANDENBERG } = await import("@/app/_lib/publish/testing");
const { photoWorld } = await import("@/app/_lib/photos/testing");
const { stockLibraryPort } = await import("./stock-port");
const { approvedLibraryPhoto, memoryStockTables } = await import("./testing");
const { redressStockTenant } = await import("./stock-takedown");
const { takedownWiring } = await import("./stock-takedown-wiring");

const SLUG = "alpha-roofing";
const PHOTO = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
const DIRS = ["PROSPECTS", "SITES", "SUBSCRIPTIONS", "PUBLISH"] as const;

let dir: string;
let tables: ReturnType<typeof memoryStockTables>;

beforeEach(() => {
  publishGate.block = false;
  dir = mkdtempSync(join(tmpdir(), "northlight-takedown-live-"));
  for (const k of DIRS) process.env[`NORTHLIGHT_${k}_DIR`] = join(dir, k.toLowerCase());
  tables = memoryStockTables();
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of DIRS) delete process.env[`NORTHLIGHT_${k}_DIR`];
});

/** A published site carrying the library photo, then the photo withdrawn and re-dressed. */
async function takedownOnLiveSite() {
  await approvedLibraryPhoto(tables, PHOTO);
  await store.saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  expect((await requestSite(SLUG, { stockPort: stockLibraryPort(tables, { env: { NODE_ENV: "production" } }), timeoutMs: 20_000 })).status).toBe("ready");
  await overwriteSubscription(activePlan(SLUG));
  await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" });
  const published = await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null });
  expect(published).toMatchObject({ ok: true });
  const before = (await store.readServedSite(SLUG))!;
  expect(before.inputs!.stock.length).toBeGreaterThan(0);

  const world = photoWorld();
  const wired = takedownWiring(tables, "files").redress;
  return async () => {
    const { outcome } = await redressStockTenant(SLUG, PHOTO, { ...wired, owner: { tables: world.tables, review: world.review } });
    expect(outcome.kind).toBe("promoted");
    const served = (await store.readServedSite(SLUG))!;
    expect(served.inputs!.stock).toEqual([]);
    return { served, published: (await publishStore().latestEvent(SLUG, "publish"))?.siteRef };
  };
}

describe("a stock takedown on a live site", () => {
  it("publishes the version without the photo, so the site stays up", async () => {
    const redress = await takedownOnLiveSite();
    const { served, published } = await redress();
    expect(published).toBe(served.ref);
  });

  it("still takes the photo off when the publish gate refuses, and records why", async () => {
    const redress = await takedownOnLiveSite();
    publishGate.block = true;
    const { served, published } = await redress();
    expect(published).not.toBe(served.ref);
    expect(readFileSync(join(dir, "sites", SLUG, "promote-failure.json"), "utf8")).toContain("fixture_copy");
  });
});
