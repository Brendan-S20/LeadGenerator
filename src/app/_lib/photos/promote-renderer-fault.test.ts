import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";

/**
 * Defense in depth: the promote's own owner image rule (ADR-0019 decision 6,
 * "the QA gate fails any image not resolving to an approved, licensed media
 * row of the same tenant") catches a renderer that draws something the map
 * never offered. The renderer is wrapped here to plant one such image when it
 * draws owner photos; the promote must fail its gate and leave the served
 * site as it was.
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

const FOREIGN = "9a9a9a9a-9a9a-4a9a-8a9a-9a9a9a9a9a9a";
const fault = vi.hoisted(() => ({ mode: "inject" as "inject" | "drop" | "none", dropId: "" }));

vi.mock("@/app/_lib/sites/render", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/sites/render")>();
  return {
    ...real,
    renderFromInputs: (inputs: Parameters<typeof real.renderFromInputs>[0], ctx: Parameters<typeof real.renderFromInputs>[1]) => {
      if (fault.mode === "drop") {
        // A renderer that silently stops drawing one photo.
        const kept = Object.fromEntries(Object.entries(inputs.ownerPhotos).filter(([, p]) => p?.mediaId !== fault.dropId));
        return real.renderFromInputs({ ...inputs, ownerPhotos: kept }, ctx);
      }
      const pages = real.renderFromInputs(inputs, ctx);
      if (fault.mode === "none" || Object.keys(inputs.ownerPhotos).length === 0) return pages;
      return { ...pages, "/": pages["/"]!.replace("</body>", `<img src="/_media/${FOREIGN}/640.webp" alt="x"></body>`) };
    },
  };
});

const { requestSite } = await import("@/app/_lib/sites/generate");
const store = await import("@/app/_lib/sites/store");
const { promoteOwnerPhotos } = await import("./promote");
const { approvePhotos } = await import("./review");
const { photoWorld, sendOwnerPhotos } = await import("./testing");

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const SLUG = "alpha-roofing";
let dir: string;
let roots: import("@/app/_lib/sites/store").StoreRoots;

beforeEach(() => {
  fault.mode = "inject";
  dir = mkdtempSync(join(tmpdir(), "northlight-promote-fault-"));
  roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("a renderer fault is caught by the promote's image rule", () => {
  it("an image under /_media that no approved row of this tenant backs fails the gate; nothing served changes", async () => {
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
    const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), "proof.json");
    await store.saveProspect({ slug: SLUG, facts, proof }, roots);
    setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    expect((await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 })).status).toBe("ready");

    const world = photoWorld();
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew!], "Test Operator", { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now });
    const before = await store.readServedSite(SLUG, roots);
    const sent: unknown[] = [];

    const outcome = await promoteOwnerPhotos(SLUG, {
      tables: world.tables,
      review: world.review,
      bytes: world.bytes,
      sites: {
        readServed: (slug) => store.readServedSite(slug, roots),
        promote: (slug, args) => store.promoteServedSite(slug, args, roots),
        recordFailure: (slug, failure) => store.recordPromoteFailure(slug, failure, roots),
      },
      prospect: (slug) => store.loadProspect(slug, roots),
      recipient: async () => "owner@alpha-roofing.test",
      siteLink: async () => "https://alpha-roofing.customerready.app/?k=t",
      email: { send: async (m) => void sent.push(m) },
      replyTo: "photos@northlight.test",
      now: () => world.now,
    });

    expect(outcome.kind).toBe("qa_failed");
    if (outcome.kind === "qa_failed") expect(outcome.findings.map((f) => f.rule)).toContain("ADR-0019 image-unresolved");
    expect((await store.readServedSite(SLUG, roots))!.ref).toBe(before!.ref);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("ruling B1: a renderer that stops drawing a served photo cannot take it down; the promote refuses unrequested_removal and writes nothing", async () => {
    fault.mode = "none";
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
    const proof = parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), "proof.json");
    await store.saveProspect({ slug: SLUG, facts, proof }, roots);
    setProviders({ models: fakeModelProvider(VANDENBERG), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    expect((await requestSite(SLUG, { roots, stockPort: null, timeoutMs: 10_000 })).status).toBe("ready");
    const world = photoWorld();
    const deps = { tables: world.tables, review: world.review, bytes: world.bytes, now: () => world.now };
    const sent: unknown[] = [];
    const promoteDeps = {
      ...deps,
      sites: {
        readServed: (slug: string) => store.readServedSite(slug, roots),
        promote: (slug: string, args: Parameters<typeof store.promoteServedSite>[1]) => store.promoteServedSite(slug, args, roots),
        recordFailure: (slug: string, failure: Parameters<typeof store.recordPromoteFailure>[1]) => store.recordPromoteFailure(slug, failure, roots),
      },
      prospect: (slug: string) => store.loadProspect(slug, roots),
      recipient: async () => "owner@alpha-roofing.test",
      siteLink: async () => "https://alpha-roofing.customerready.app/?k=t",
      email: { send: async (m: unknown) => void sent.push(m) },
      replyTo: "photos@northlight.test",
    };
    const { ids } = await sendOwnerPhotos(world, SLUG, ["crew"]);
    await approvePhotos(SLUG, [ids.crew!], "Test Operator", deps);
    expect((await promoteOwnerPhotos(SLUG, promoteDeps)).kind).toBe("promoted");
    const before = await store.readServedSite(SLUG, roots);
    const ledger = await world.review.siteActions.listBySlug(SLUG);
    sent.length = 0;

    const pair = await sendOwnerPhotos(world, SLUG, ["job1_before", "job1_after"]);
    await approvePhotos(SLUG, [pair.ids.job1_before!, pair.ids.job1_after!], "Test Operator", deps);
    fault.mode = "drop";
    fault.dropId = ids.crew!;
    const outcome = await promoteOwnerPhotos(SLUG, promoteDeps);
    expect(outcome).toMatchObject({ kind: "refused", reason: "unrequested_removal" });
    expect((await store.readServedSite(SLUG, roots))!.ref).toBe(before!.ref);
    expect(await world.review.siteActions.listBySlug(SLUG)).toEqual(ledger);
    expect(sent).toEqual([]);
  });
});

