import { describe, expect, it } from "vitest";
import { canonicalJson, digestOf, parseStoredInputs } from "./inputs";

/**
 * The stored inputs' own rules: digests that do not depend on key order (so
 * jsonb's reordering never reads as "the facts changed"), and a parse that
 * refuses what the renderer's contract refuses.
 */

describe("digests", () => {
  it("do not depend on key order, and do depend on values", () => {
    expect(canonicalJson({ b: 1, a: { d: [2, { f: 1, e: 0 }], c: null } })).toBe('{"a":{"c":null,"d":[2,{"e":0,"f":1}]},"b":1}');
    expect(digestOf({ a: 1, b: 2 })).toBe(digestOf({ b: 2, a: 1 }));
    expect(digestOf({ a: 1, b: 2 })).not.toBe(digestOf({ a: 1, b: 3 }));
  });
});

describe("parseStoredInputs", () => {
  it("is null for a site stored before inputs existed, and for anything not this schema", () => {
    expect(parseStoredInputs(null)).toBeNull();
    expect(parseStoredInputs({})).toBeNull();
    expect(parseStoredInputs({ schema: 2 })).toBeNull();
  });

  it("refuses an owner photo keyed under a kind it was not asked for (the renderer's contract)", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const fixture = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
    const plan = JSON.parse(readFileSync(join(fixture, "plan.json"), "utf8")) as unknown;
    const { readdirSync } = await import("node:fs");
    const pages = readdirSync(join(fixture, "pages"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => JSON.parse(readFileSync(join(fixture, "pages", f), "utf8")) as unknown);
    const id = "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d";
    const photo = (slot: string) => ({
      mediaId: id,
      slot,
      variants: { avif: { "640": `/_media/${id}/640.avif` }, webp: { "640": `/_media/${id}/640.webp` } },
      width: 1600,
      height: 1000,
      alt: "Alpha Roofing crew on a job",
    });
    const base = {
      schema: 1,
      plan,
      pages,
      stock: [],
      presentation: { theme: "ironwood", accent: "a", motif: "m", rhythm: "r" },
      siteUrl: "https://alpha-roofing.customerready.app",
      surface: "preview",
      previewBanner: true,
      factsSha256: "0".repeat(64),
      proofSha256: null,
      seed: "alpha-roofing",
    };
    expect(parseStoredInputs({ ...base, ownerPhotos: { crew: photo("crew") } })).not.toBeNull();
    expect(parseStoredInputs({ ...base, ownerPhotos: { hero: photo("crew") } })).toBeNull();
  });
});
