import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { parseFixtureProof } from "@/lib/pipeline/fixture-proof";
import { BusinessFacts, PRACTICE_AREAS, PRACTICE_AREAS_HELD_FROM_SALE } from "@/lib/schemas/site";
import { CONFIRMABLE_FACT_KEYS } from "@/app/_lib/sites/attestations";
import { buildCandidate } from "@/app/_lib/sites/candidate";
import * as files from "@/app/_lib/sites/files";
import type { StoredSiteInputs } from "@/app/_lib/sites/inputs";
import type { ServedSite, StoredSite } from "@/app/_lib/sites/store";
import { PACKS_HELD_FROM_SALE, PRACTICE_AREA_RELEASE_ENABLED, saleHoldOf } from "./sale-hold";

/**
 * PB1 (docs/03, section 13.2, "Condition PB1"): claim and checkout refuse a
 * professional_b2b tenant whose business is law, insurance or financial
 * advice. Nothing on record tells those apart from bookkeeping or consulting,
 * so the hold fails closed on the pack (the queen's decision, kk22, option
 * A): every professional_b2b tenant, read from the served version's
 * `inputs.plan.pack`; a tenant with no served site, no stored inputs, or a
 * read that fails is held too, because its pack cannot be shown.
 */

const VANDENBERG = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
const facts = () => BusinessFacts.parse(JSON.parse(readFileSync(join(VANDENBERG, "facts.json"), "utf8")) as unknown);
const proof = () => parseFixtureProof(readFileSync(join(VANDENBERG, "proof.json"), "utf8"), join(VANDENBERG, "proof.json"));

const servedWith = (inputs: Partial<StoredSiteInputs> | null): ServedSite =>
  ({ ref: "r", pages: { "/": "<html></html>" }, generation: {}, inputs }) as unknown as ServedSite;
const pack = (id: string) => servedWith({ plan: { pack: id } } as unknown as StoredSiteInputs);

describe("saleHoldOf, over the served version", () => {
  it("holds exactly professional_b2b among the packs", () => {
    expect(PACKS_HELD_FROM_SALE).toEqual(["professional_b2b"]);
  });

  it("holds a professional_b2b tenant and no trade pack", async () => {
    expect(await saleHoldOf("s", { readServed: async () => pack("professional_b2b") })).toEqual({ held: true, why: "pack_held" });
    for (const id of ["trades_emergency", "trades_replacement", "showroom_retail", "auto_marine", "medical_dental"]) {
      expect(await saleHoldOf("s", { readServed: async () => pack(id) })).toEqual({ held: false });
    }
  });

  it("fails closed: no site, no stored inputs, or a read that throws is held", async () => {
    expect(await saleHoldOf("s", { readServed: async () => null })).toEqual({ held: true, why: "no_site" });
    expect(await saleHoldOf("s", { readServed: async () => servedWith(null) })).toEqual({ held: true, why: "no_inputs" });
    expect(await saleHoldOf("s", { readServed: async () => Promise.reject(new Error("down")) })).toEqual({ held: true, why: "read_failed" });
  });
});

describe("saleHoldOf through the real store (files)", () => {
  let dir: string;
  let site: StoredSite & { inputs: StoredSiteInputs };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "northlight-sale-hold-"));
    process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
    setProviders({
      models: fakeModelProvider(VANDENBERG),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const built = await buildCandidate({ slug: "trade-roofing", record: { slug: "trade-roofing", facts: facts(), proof: proof() }, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
    if (built.status !== "built") throw new Error("the vandenberg replay should build");
    site = built.site;
    const roots = { prospectsRoot: join(dir, "prospects"), sitesRoot: join(dir, "sites") };
    files.writeStoredSite("trade-roofing", site, roots);
    files.writeStoredSite("pb-firm", { ...site, inputs: { ...site.inputs, plan: { ...site.inputs.plan, pack: "professional_b2b" } } }, roots);
    files.writeStoredSite("bare-site", { pages: site.pages, generation: site.generation }, roots);
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
    delete process.env.NORTHLIGHT_SITES_DIR;
  });

  it("reads the served inputs' pack: a roofer is open, a professional firm is held", async () => {
    expect(await saleHoldOf("trade-roofing")).toEqual({ held: false });
    expect(await saleHoldOf("pb-firm")).toEqual({ held: true, why: "pack_held" });
  });

  it("a site stored without inputs, and a slug with nothing served, are held", async () => {
    expect(await saleHoldOf("bare-site")).toEqual({ held: true, why: "no_inputs" });
    expect(await saleHoldOf("nothing-served")).toEqual({ held: true, why: "no_site" });
  });
});

describe("PB1 option B: the practice area releases bookkeeping, accounting and consulting", () => {
  const firm = async (area: string | undefined, deps: Record<string, unknown> = {}) =>
    saleHoldOf("pb-firm", {
      readServed: async () => pack("professional_b2b"),
      readFacts: async () => ({ ...facts(), ...(area ? { practiceArea: area } : {}) }) as BusinessFacts,
      practiceAreaConfirmable: true,
      ...deps,
    });

  it("releases accounting, bookkeeping and consulting; holds law, insurance, financial advice and an absent area as pack_held", async () => {
    for (const area of ["accounting", "bookkeeping", "consulting"]) expect(await firm(area), area).toEqual({ held: false });
    for (const area of [...PRACTICE_AREAS_HELD_FROM_SALE, undefined]) expect(await firm(area), String(area)).toEqual({ held: true, why: "pack_held" });
  });

  it("covers every practice area: each is either released or held, none forgotten", async () => {
    for (const area of PRACTICE_AREAS) {
      const held = (PRACTICE_AREAS_HELD_FROM_SALE as readonly string[]).includes(area);
      expect(await firm(area), area).toEqual(held ? { held: true, why: "pack_held" } : { held: false });
    }
  });

  it("fails closed: no record, or a read that throws, is held", async () => {
    expect(await firm("bookkeeping", { readFacts: async () => null })).toEqual({ held: true, why: "pack_held" });
    expect(await firm("bookkeeping", { readFacts: async () => Promise.reject(new Error("down")) })).toEqual({ held: true, why: "read_failed" });
  });

  it("releases nothing until the owner can confirm the area: while practiceArea is not a confirmable fact, every professional tenant stays held", async () => {
    expect(await firm("bookkeeping", { practiceAreaConfirmable: false })).toEqual({ held: true, why: "pack_held" });
  });

  it("the release switch is exactly whether practiceArea is a confirmable fact, so neither can move without the other", () => {
    expect(PRACTICE_AREA_RELEASE_ENABLED).toBe((CONFIRMABLE_FACT_KEYS as readonly string[]).includes("practiceArea"));
  });

  it("a trade pack never reads the practice area", async () => {
    let reads = 0;
    const out = await saleHoldOf("roofer", {
      readServed: async () => pack("trades_replacement"),
      readFacts: async () => {
        reads += 1;
        return null;
      },
      practiceAreaConfirmable: true,
    });
    expect(out).toEqual({ held: false });
    expect(reads).toBe(0);
  });
});
