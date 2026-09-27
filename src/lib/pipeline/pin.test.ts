import { beforeEach, describe, expect, it, vi } from "vitest";
import { join } from "node:path";
import { BusinessFacts, SitePlan } from "@/lib/schemas/site";
import { fakeModelProvider, loadFixture } from "@/lib/providers/models/fake";
import { setProviders } from "@/lib/providers";
import type { ModelProvider } from "@/lib/providers/types";
import { derivePresentation } from "@/lib/design/derive";
import { optionsFor, type PresentationRecord } from "@/lib/design/variation";
import { PACKS } from "@/lib/industry/packs";
import { loadFixtureProof } from "./fixture-proof";
import { generateSite, GenerationPinError, isGenerationPinError, type GenerationPin } from "./run";

/**
 * PL1: the generation pin. ADR-0023 decision 6, INV-20. A regenerate of a
 * served site keeps its theme and its presentation; the pin lands after PLAN,
 * so WRITE, DRESS, plan fit and the rendered gate see only the pinned look.
 *
 * WRITE's prompt and the renderer are wrapped with pass-through spies so the
 * test can see the plan and presentation each of them was actually handed.
 */

const seen = vi.hoisted(() => ({
  writePlans: [] as Array<{ theme: string }>,
  renders: [] as Array<{ theme: string; presentation: unknown; hasPresentation: boolean }>,
}));

vi.mock("@/lib/prompts/site", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/prompts/site")>();
  return {
    ...actual,
    writeUser: (...args: Parameters<typeof actual.writeUser>) => {
      seen.writePlans.push({ theme: args[1].theme });
      return actual.writeUser(...args);
    },
  };
});

vi.mock("@/lib/render/html", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/render/html")>();
  return {
    ...actual,
    renderSite: (input: Parameters<typeof actual.renderSite>[0]) => {
      seen.renders.push({ theme: input.plan.theme, presentation: input.presentation, hasPresentation: "presentation" in input });
      return actual.renderSite(input);
    },
  };
});

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");
const ROOFING = join(FIXTURES, "vandenberg-roofing");
const BARE = join(FIXTURES, "bare-listing");

let modelCalls = 0;

function configure(dir: string) {
  const inner = fakeModelProvider(dir);
  const counting: ModelProvider = {
    structured(args) {
      modelCalls += 1;
      return inner.structured(args);
    },
  };
  setProviders({
    models: counting,
    places: null as never,
    gbp: null as never,
    domains: null as never,
    email: null as never,
    outbound: null as never,
  });
}

const roofingFacts = () => BusinessFacts.parse(loadFixture(ROOFING, "facts.json"));
const roofingProof = () => loadFixtureProof(ROOFING);
const roofingPlan = () => SitePlan.parse(loadFixture(ROOFING, "plan.json"));
const bareFacts = () => BusinessFacts.parse(loadFixture(BARE, "facts.json"));

/** A presentation for `theme` that is not what ADR-0010 would derive for the fixture's slug, so reuse is distinguishable from re-derivation. */
function notDerived(theme: PresentationRecord["theme"], seed: string): PresentationRecord {
  const derived = derivePresentation(seed, theme);
  const other = (axis: "accent" | "motif" | "rhythm") => {
    const ids = optionsFor(axis, theme);
    return ids.find((id) => id !== derived[axis]) ?? ids[0]!;
  };
  return { theme, accent: other("accent"), motif: other("motif"), rhythm: other("rhythm") };
}

beforeEach(() => {
  seen.writePlans.length = 0;
  seen.renders.length = 0;
  modelCalls = 0;
});

describe("generateSite pin: the pinned theme survives PLAN", () => {
  beforeEach(() => configure(ROOFING));

  it("overrides the fixture PLAN's theme before WRITE, the gate and the returned plan", async () => {
    // The recorded PLAN picks ironwood. The served site is heritage.
    expect(roofingPlan().theme).toBe("ironwood");
    expect(PACKS.trades_replacement.themes).toContain("heritage");
    const pin: GenerationPin = { presentation: notDerived("heritage", "vandenberg-roofing") };

    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin });

    expect(result.plan.theme).toBe("heritage");
    // Every WRITE call was handed the pinned plan, never the model's.
    expect(seen.writePlans.length).toBe(roofingPlan().pages.length);
    expect(seen.writePlans.every((p) => p.theme === "heritage")).toBe(true);
    // The rendered gate drew every page with the pinned theme and presentation.
    expect(seen.renders.length).toBe(result.pages.length);
    for (const r of seen.renders) {
      expect(r.theme).toBe("heritage");
      expect(r.presentation).toEqual(pin.presentation);
    }
    expect(result.qa.passed).toBe(true);
    // Only the theme moved: the rest of the plan is the model's.
    const { theme: _pinned, ...restPinned } = result.plan;
    const { theme: _model, ...restModel } = roofingPlan();
    expect(restPinned).toEqual(restModel);
  });

  it("lets plan fit judge the pinned theme: a pin the pack forbids fails the gate, with no fallback", async () => {
    // harbor is not a trades_replacement theme. The model's ironwood would pass;
    // the gate must judge harbor and block, not quietly keep ironwood.
    expect(PACKS.trades_replacement.themes).not.toContain("harbor");
    const pin: GenerationPin = { presentation: derivePresentation("vandenberg-roofing", "harbor") };

    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin });

    expect(result.plan.theme).toBe("harbor");
    expect(result.qa.passed).toBe(false);
    const mismatch = result.qa.findings.filter((f) => f.rule === "pack theme-mismatch");
    expect(mismatch).toHaveLength(1);
    expect(mismatch[0]!.detail).toContain('"harbor"');
  });

  it("pins on a second pack too: bare-listing PLAN picks foundry, the pin keeps dispatch", async () => {
    configure(BARE);
    const pin: GenerationPin = { presentation: notDerived("dispatch", "bare-listing") };
    const result = await generateSite(bareFacts(), { surface: "preview", pin });
    expect(result.plan.theme).toBe("dispatch");
    expect(result.qa.findings.filter((f) => f.rule === "pack theme-mismatch")).toEqual([]);
    expect(result.presentation).toEqual(pin.presentation);
  });
});

describe("generateSite pin: the presentation is reused verbatim", () => {
  beforeEach(() => configure(ROOFING));

  it("returns exactly the pinned record, not a re-derivation", async () => {
    const pin: GenerationPin = { presentation: notDerived("ironwood", "vandenberg-roofing") };
    expect(pin.presentation).not.toEqual(derivePresentation("vandenberg-roofing", "ironwood"));

    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin });

    expect(result.presentation).toEqual(pin.presentation);
    // A snapshot, so the caller's record and the result never alias.
    expect(result.presentation).not.toBe(pin.presentation);
  });

  it("keeps a retired option id as stored rather than normalizing it", async () => {
    // INV-20: the renderer falls back for a retired id at draw time; the pin
    // does not rewrite the stored record on the way through.
    const pin: GenerationPin = { presentation: { theme: "ironwood", accent: "retired-accent-id", motif: "retired-motif-id", rhythm: "retired-rhythm-id" } };
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin });
    expect(result.presentation).toEqual(pin.presentation);
    expect(seen.renders.every((r) => JSON.stringify(r.presentation) === JSON.stringify(pin.presentation))).toBe(true);
  });

  it("is not changed by the caller mutating its record mid-run", async () => {
    const record = { ...notDerived("heritage", "vandenberg-roofing") };
    const expected = { ...record };
    const running = generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin: { presentation: record } });
    record.theme = "foundry";
    record.accent = "changed";
    const result = await running;
    expect(result.plan.theme).toBe("heritage");
    expect(result.presentation).toEqual(expected);
  });
});

describe("generateSite pin: an unknown theme refuses", () => {
  beforeEach(() => configure(ROOFING));

  it("throws a typed GenerationPinError before any model call", async () => {
    const pin = { presentation: { theme: "neon", accent: "a", motif: "m", rhythm: "r" } } as unknown as GenerationPin;
    const run = generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview", pin });
    await expect(run).rejects.toBeInstanceOf(GenerationPinError);
    await run.catch((err: unknown) => {
      expect(isGenerationPinError(err)).toBe(true);
      const e = err as GenerationPinError;
      expect(e.kind).toBe("unknown_theme");
      expect(e.theme).toBe("neon");
      expect(e.name).toBe("GenerationPinError");
    });
    expect(modelCalls).toBe(0);
    expect(seen.writePlans).toEqual([]);
  });

  it("refuses a missing theme and a presentation missing an axis, also before spending", async () => {
    const noTheme = { presentation: { accent: "a", motif: "m", rhythm: "r" } } as unknown as GenerationPin;
    await expect(generateSite(roofingFacts(), { pin: noTheme })).rejects.toMatchObject({ kind: "unknown_theme" });
    const noAccent = { presentation: { theme: "ironwood", motif: "m", rhythm: "r" } } as unknown as GenerationPin;
    await expect(generateSite(roofingFacts(), { pin: noAccent })).rejects.toMatchObject({ kind: "malformed_presentation", theme: "ironwood" });
    expect(modelCalls).toBe(0);
  });
});

describe("generateSite without a pin is unchanged", () => {
  beforeEach(() => configure(ROOFING));

  it("keeps the model's theme, adds no presentation key and renders the gate without one", async () => {
    const result = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "preview" });
    expect(result.plan).toEqual(roofingPlan());
    expect(Object.keys(result).sort()).toEqual(["costUsd", "ms", "pages", "plan", "qa", "stock", "stockSkipped"]);
    expect("presentation" in result).toBe(false);
    expect(seen.writePlans.every((p) => p.theme === "ironwood")).toBe(true);
    expect(seen.renders.length).toBeGreaterThan(0);
    expect(seen.renders.every((r) => !r.hasPresentation)).toBe(true);
  });

  it("gives the same output as an explicit `pin: undefined`", async () => {
    const strip = <T extends { ms: number }>(r: T) => {
      const { ms: _ms, ...rest } = r;
      return rest;
    };
    const a = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "publish" });
    const b = await generateSite(roofingFacts(), { proof: roofingProof(), surface: "publish", pin: undefined });
    expect(JSON.stringify(strip(b))).toBe(JSON.stringify(strip(a)));
  });
});
