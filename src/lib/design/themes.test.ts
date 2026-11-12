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
    `mark:${t.shape.signature}`,
    `depth:${t.shape.depth}`,
    `brand:${t.layout.brand}`,
    `align:${t.layout.align}`,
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
    if (!font.webfont) return;
    expect(font.webfont.family).not.toContain(",");
    const family = font.webfont.family;
    expect(`${font.heading} ${font.body}`).toContain(family);
  });

  it("gives every theme its own accent", () => {
    const accents = THEME_IDS.map((id) => theme(id).color.accent.toLowerCase());
    expect(new Set(accents).size).toBe(accents.length);
  });

  /**
   * The real rule. Two themes may share a hue family; they may not share a
   * composition. The floor was three of nine dimensions. The elevation pass
   * added four more that are visible in the first second, a graphic signature,
   * a depth language, a brand lockup and a hero axis, and no theme borrows any
   * of the four from another, so the honest floor is now seven of thirteen.
   * Raising it is the point: three dimensions apart was passing while five
   * themes still read as one template.
   */
  it("keeps every pair of themes at least seven structural choices apart", () => {
    const tooClose: string[] = [];
    for (let i = 0; i < THEME_IDS.length; i += 1) {
      for (let j = i + 1; j < THEME_IDS.length; j += 1) {
        const a = signature(theme(THEME_IDS[i]!));
        const b = signature(theme(THEME_IDS[j]!));
        const differences = a.filter((value, k) => value !== b[k]).length;
        if (differences < 7) {
          tooClose.push(`${THEME_IDS[i]} and ${THEME_IDS[j]} differ in only ${differences}`);
        }
      }
    }
    expect(tooClose).toEqual([]);
  });

  /**
   * The four signature dimensions are not shared at all. A texture, a shadow
   * language, a way of setting the business name and a hero axis are the things
   * a viewer could describe afterwards, and two themes that share one of them
   * are one theme with two palettes.
   */
  it("gives every theme its own signature, depth, brand mark and hero axis", () => {
    const unique = (key: (t: Theme) => string) =>
      new Set(THEME_IDS.map((id) => key(theme(id)))).size;
    expect(unique((t) => t.shape.signature)).toBe(THEME_IDS.length);
    expect(unique((t) => t.shape.depth)).toBe(THEME_IDS.length);
    expect(unique((t) => t.layout.brand)).toBe(THEME_IDS.length);
    /* Alignment only has two values, so the rule is that exactly one theme
       leaves the left edge. Two centered themes and the axis stops being a
       differentiator. */
    expect(THEME_IDS.filter((id) => theme(id).layout.align === "center")).toHaveLength(1);
  });

  it("uses every structural variant the renderer supports", () => {
    const used = (key: (t: Theme) => string) => new Set(THEME_IDS.map((id) => key(theme(id))));
    expect(used((t) => t.layout.header)).toEqual(new Set(["bar", "stacked", "split", "rail"]));
    expect(used((t) => t.layout.hero)).toEqual(new Set(["stacked", "split", "panel", "card", "promise", "bleed", "offer"]));
    expect(used((t) => t.layout.list)).toEqual(
      new Set(["numbered", "rules", "cards", "ticks", "table"]),
    );
    expect(used((t) => t.shape.rule)).toEqual(
      new Set(["none", "accent-bar", "double", "tag", "index"]),
    );
  });

  /**
   * The inverted band. One band per page flips onto `ink` so a nine section
   * scroll has more than two changes of value in it. `checkTheme` does not
   * enumerate those pairs because they are a render decision rather than a
   * palette one, so they are asserted here, at the same 4.5 floor.
   *
   * `accent` is deliberately absent: it measures 1.67 to 3.00 against `ink`
   * across the five themes, which is why nothing on the inverted band is drawn
   * in it.
   */
  it.each(THEME_IDS)("%s reads on the inverted band", (id) => {
    const c = theme(id).color;
    expect(contrastRatio(c.surface, c.ink)).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio(c.inverse, c.ink)).toBeGreaterThanOrEqual(4.5);
    /* The inverted band's own prose must still be quieter than its headings,
       or the flip buys nothing. */
    expect(contrastRatio(c.inverse, c.ink)).toBeLessThan(contrastRatio(c.surface, c.ink));
  });

  /**
   * The preview notice sits on `ink` at the very top of a cold link, and its
   * second line is set in the same muted inverse.
   */
  it.each(THEME_IDS)("%s keeps the preview notice legible", (id) => {
    const c = theme(id).color;
    expect(contrastRatio(c.inverse, c.ink)).toBeGreaterThanOrEqual(4.5);
  });
});
