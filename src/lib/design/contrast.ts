import { contrastRatio, type Finding } from "@/lib/pipeline/qa";
import type { Presentation } from "./variation";
import { presentationColor } from "./variation";
import { blend, grainFor } from "./grain";

/**
 * Contrast, checked on what is actually rendered.
 *
 * `checkTheme` in the QA gate checks a theme's own palette. Once an accent
 * alternate exists, a theme's own palette is no longer what reaches the screen,
 * so a gate that only checks the theme is checking a colour nobody sees. This
 * runs the same pairs against the resolved presentation, and the design suite
 * runs it over every presentation the system can produce, which is a few hundred
 * pure comparisons and costs milliseconds. ADR-0010 decision 6: the analytic
 * axes carry the combinatorics so the rendered ones do not have to.
 *
 * The pairs are the ones the renderer draws, plus the two the inverted band
 * introduced. `accent` on `ink` is deliberately absent: it measures 1.67 to 3.00
 * across the themes, which is why nothing on an inverted band is drawn in it.
 */
export function checkPresentation(p: Presentation): Finding[] {
  const c = presentationColor(p);
  const id = `${p.theme.id}/${p.ids.accent}`;
  const pairs: Array<[string, string, string]> = [
    [c.ink, c.surface, `${id}: body text on surface`],
    [c.ink, c.surfaceAlt, `${id}: body text on the banded surface`],
    [c.inkMuted, c.surface, `${id}: secondary text on surface`],
    [c.inkMuted, c.surfaceAlt, `${id}: secondary text on the banded surface`],
    [c.accentInk, c.accent, `${id}: button text on the accent`],
    [c.accent, c.surface, `${id}: accent marks on surface`],
    [c.accent, c.surfaceAlt, `${id}: accent marks on the banded surface`],
    /* The inverted band, one per page. Marks are drawn in `surface` and prose
       in `inverse`, both on `ink`. */
    [c.surface, c.ink, `${id}: marks on the inverted band`],
    [c.inverse, c.ink, `${id}: prose on the inverted band`],
    /* The closing band and the call bar put page-surface buttons on the accent. */
    [c.ink, c.surface, `${id}: the closing band's solid button`],
    /* Grain (docs/05 5.5), on the three grounds that carry it, measured at
       the worst pixel: the ground moved the theme's full grain opacity toward
       the colour of the text on it. */
    ...grainPairs(p, id),
    /* No row for the stock band. It had one, the credit line in `ink-muted`
       on `surface`, until the INV-29 bound 6 amendment of 2026-09-26 retired
       the visible credit. The band now sets no text, so it adds no pair. */
  ];
  const findings: Finding[] = [];
  for (const [fg, bg, label] of pairs) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < 4.5) {
      findings.push({
        severity: "blocker",
        rule: "wcag contrast",
        where: label,
        detail: `Contrast ratio ${ratio.toFixed(2)} is below the 4.5 minimum for ${fg} on ${bg}.`,
      });
    }
  }
  return findings;
}

/**
 * The text pairs on a grained ground, against the worst pixel of grain. The
 * grain is drawn in the text colour of its ground, so every pixel of it moves
 * the ground toward the text: this is the lowest contrast any glyph can sit on.
 */
function grainPairs(p: Presentation, id: string): Array<[string, string, string]> {
  const c = presentationColor(p);
  const g = grainFor(p.theme).opacity;
  /* Issue #196: the three direction heroes sit on `ink` and draw marks in
     `surface` and prose in `inverse`, the inverted band's own pairs, so they
     are measured on the ink ground the way the inverted band is. */
  const onInk = p.theme.layout.hero === "promise" || p.theme.layout.hero === "bleed" || p.theme.layout.hero === "offer";
  const hero = p.theme.layout.heroInverted
    ? blend(c.accent, c.accentInk, g)
    : onInk
      ? blend(c.ink, c.surface, g)
      : blend(c.surface, c.ink, g);
  const heroText: Array<[string, string]> = p.theme.layout.heroInverted
    ? [[c.accentInk, "hero text on the grained accent hero"]]
    : onInk
      ? [
          [c.surface, "hero text on the grained ink hero"],
          [c.inverse, "secondary hero text on the grained ink hero"],
        ]
      : [
          [c.ink, "hero text on the grained hero"],
          [c.inkMuted, "secondary hero text on the grained hero"],
          [c.accent, "accent marks on the grained hero"],
        ];
  const invert = blend(c.ink, c.surface, g);
  const final = blend(c.accent, c.accentInk, g);
  return [
    ...heroText.map(([fg, label]): [string, string, string] => [fg, hero, `${id}: ${label}`]),
    [c.surface, invert, `${id}: marks on the grained inverted band`],
    [c.inverse, invert, `${id}: prose on the grained inverted band`],
    [c.accentInk, final, `${id}: text on the grained closing band`],
  ];
}
