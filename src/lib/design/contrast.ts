import { contrastRatio, type Finding } from "@/lib/pipeline/qa";
import type { Presentation } from "./variation";
import { presentationColor } from "./variation";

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
    /* The stock credit line, INV-29 bound 6. Small type, so it gets its own
       named row rather than riding on "secondary text": the atmosphere band
       paints `surface` under it whatever tone the neighbouring bands carry. */
    [c.inkMuted, c.surface, `${id}: the stock credit line`],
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
