import { describe, expect, it } from "vitest";
import { THEME_IDS, THEMES, theme, type Theme } from "./themes";
import { checkTheme, contrastRatio } from "@/lib/pipeline/qa";

/**
 * The design system's own tests.
 *
 * The pipeline suite already asserts contrast, because a failing palette is a
 * publication defect. These assert the other half of ADR-0007: that the themes
 * are structurally different from each other. A theme that differs only in hue
 * is the failure this system exists to prevent, so it is a test and not a
 * review note.
 */

/** The structural dimensions a theme chooses. Color is deliberately not here. */
function signature(t: Theme): string[] {
  return [
    `density:${t.layout.density}`,
    `header:${t.layout.header}`,
    `hero:${t.layout.hero}`,
    `list:${t.layout.list}`,
    `rule:${t.shape.rule}`,
    `radius:${t.shape.radius}`,
    `case:${t.font.headingTransform}`,
    `heading:${t.font.heading}`,
    `inverted:${t.layout.heroInverted}`,
  ];
}

describe("themes", () => {
  it("has an entry for every id, with the id matching its key", () => {
    for (const id of THEME_IDS) {
      const t = theme(id);
      expect(t.id).toBe(id);
      expect(t.label.length).toBeGreaterThan(0);
      expect(t.bestFor.length).toBeGreaterThan(0);
    }
    expect(Object.keys(THEMES).sort()).toEqual([...THEME_IDS].sort());
  });

  it.each(THEME_IDS)("%s passes WCAG AA on every pair it renders", (id) => {
    expect(checkTheme(id)).toEqual([]);
  });

  it.each(THEME_IDS)("%s bands are distinguishable without being a second surface", (id) => {
    const c = theme(id).color;
    const ratio = contrastRatio(c.surface, c.surfaceAlt);
    expect(ratio).toBeGreaterThan(1.02);
    expect(ratio).toBeLessThan(1.7);
  });

  it.each(THEME_IDS)("%s loads at most one webfont family", (id) => {
    const font = theme(id).font;
    if (!font.google) return;
    expect(font.google.family).not.toContain(",");
    const family = font.google.family.replace(/\+/g, " ");
    expect(`${font.heading} ${font.body}`).toContain(family);
  });

  it("gives every theme its own accent", () => {
    const accents = THEME_IDS.map((id) => theme(id).color.accent.toLowerCase());
    expect(new Set(accents).size).toBe(accents.length);
  });

  /**
   * The real rule. Two themes may share a hue family; they may not share a
   * composition. Three dimensions is the floor at which a stranger reading two
   * sites in the same town does not think they got the same site.
   */
  it("keeps every pair of themes at least three structural choices apart", () => {
    const tooClose: string[] = [];
    for (let i = 0; i < THEME_IDS.length; i += 1) {
      for (let j = i + 1; j < THEME_IDS.length; j += 1) {
        const a = signature(theme(THEME_IDS[i]!));
        const b = signature(theme(THEME_IDS[j]!));
        const differences = a.filter((value, k) => value !== b[k]).length;
        if (differences < 3) {
          tooClose.push(`${THEME_IDS[i]} and ${THEME_IDS[j]} differ in only ${differences}`);
        }
      }
    }
    expect(tooClose).toEqual([]);
  });

  it("uses every structural variant the renderer supports", () => {
    const used = (key: (t: Theme) => string) => new Set(THEME_IDS.map((id) => key(theme(id))));
    expect(used((t) => t.layout.header)).toEqual(new Set(["bar", "stacked", "split", "rail"]));
    expect(used((t) => t.layout.hero)).toEqual(new Set(["stacked", "split", "panel", "card"]));
    expect(used((t) => t.layout.list)).toEqual(
      new Set(["numbered", "rules", "cards", "ticks", "table"]),
    );
  });
});
