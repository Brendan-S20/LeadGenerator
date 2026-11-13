import { describe, expect, it } from "vitest";
import { PACK_IDS, PACKS } from "@/lib/industry/packs";
import { THEME_IDS, THEMES } from "./themes";
import { ACCENTS, accentIdsFor, everyPresentation } from "./variation";
import { derivePresentation, rendezvous } from "./derive";
import { checkPresentation } from "./contrast";
import { GRAINS, blend, grainSvg } from "./grain";
import { contrastRatio } from "@/lib/pipeline/qa";

/**
 * Sprint kk. The pack filter on accents (docs/05 8.1.1) and the grain
 * (docs/05 5.5), both of which touch colour, so both are tests before they
 * are opinions.
 */
describe("the accent pack filter", () => {
  it("keeps the theme default and at least two accents for every pack a theme is allowed in", () => {
    for (const pack of PACK_IDS) {
      for (const theme of PACKS[pack].themes) {
        const ids = accentIdsFor(theme, pack);
        expect(ids, `${theme}/${pack}`).toContain(ACCENTS[theme].defaultId);
        expect(ids.length, `${theme}/${pack}`).toBeGreaterThanOrEqual(2);
      }
    }
  });

  it("never derives rose for a trade or an auto shop, and marine cyan only for auto and marine", () => {
    const seeds = Array.from({ length: 1500 }, (_, i) => `tenant-${i}`);
    for (const pack of ["trades_replacement", "trades_emergency", "auto_marine"] as const) {
      for (const s of seeds) expect(derivePresentation(s, "foundry", pack).accent).not.toBe("rose");
    }
    for (const pack of ["trades_replacement", "trades_emergency"] as const) {
      for (const s of seeds) expect(derivePresentation(s, "ironwood", pack).accent).not.toBe("marine");
    }
    expect(seeds.some((s) => derivePresentation(s, "ironwood", "auto_marine").accent === "marine")).toBe(true);
  });

  it("moves only the holders of a filtered accent, and keeps everyone else's pick exactly (rendezvous)", () => {
    const seeds = Array.from({ length: 2000 }, (_, i) => `seed-${i}`);
    for (const theme of THEME_IDS) {
      for (const pack of PACK_IDS) {
        const allowed = new Set(accentIdsFor(theme, pack));
        for (const s of seeds) {
          const unfiltered = rendezvous(s, "accent", ACCENTS[theme].options.map((o) => o.id));
          const filtered = derivePresentation(s, theme, pack).accent;
          if (allowed.has(unfiltered)) expect(filtered).toBe(unfiltered);
          else expect(allowed.has(filtered)).toBe(true);
        }
      }
    }
  });

  it("derives exactly what it always did when no pack is passed", () => {
    for (const theme of THEME_IDS) {
      expect(accentIdsFor(theme)).toEqual(ACCENTS[theme].options.map((o) => o.id));
      for (let i = 0; i < 200; i += 1) {
        expect(derivePresentation(`s${i}`, theme).accent).toBe(rendezvous(`s${i}`, "accent", ACCENTS[theme].options.map((o) => o.id)));
      }
    }
  });
});

describe("grain", () => {
  it("gives every signature one grain, and every theme's grain is used by a theme", () => {
    expect(Object.keys(GRAINS).sort()).toEqual(THEME_IDS.map((id) => THEMES[id].shape.signature).sort());
  });

  it("holds every text pair on a grained ground at AA at the worst pixel, over every presentation", () => {
    const all = everyPresentation();
    expect(all).toHaveLength(THEME_IDS.length * 27);
    expect(all.flatMap(checkPresentation)).toEqual([]);
  });

  it("fails the check when a grain is too strong, so the rows are live", () => {
    const [p] = everyPresentation().filter((x) => x.theme.id === "ironwood" && x.accent.id === "safety");
    const strong = blend(p!.theme.color.surface, p!.theme.color.ink, 0.2);
    expect(contrastRatio(p!.accent.color.accent, strong)).toBeLessThan(4.5);
  });

  it("is inline SVG with no request, no data URI and nothing but its own fragment reference", () => {
    const svg = grainSvg(THEMES.harbor, "grain-1");
    expect(svg).toContain('<filter id="grain-1"');
    expect(svg.match(/url\([^)]*\)/g)).toEqual(["url(#grain-1)"]);
    expect(svg).not.toMatch(/data:|href|<image/);
  });
});
