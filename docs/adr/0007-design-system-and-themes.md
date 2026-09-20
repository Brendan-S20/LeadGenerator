# ADR-0007: A fixed design system with themes, not per-site design

- Status: accepted
- Date: 2026-09-20

## Context
The first renderer let the model return hex values and had one layout. Two things followed. Every
generated site looked the same apart from the hue, and the palettes were unvalidated, so nothing
stopped a model from producing text that failed contrast on a phone in daylight. Nobody reviews
these sites before they go live, which makes an unvalidated palette a real defect rather than a
tolerable one.

## Decision
`src/lib/design/` holds one scale and a set of hand built themes. The model's only design decision
is picking a theme id from an enum. Themes differ structurally, not only by color: each sets a
header treatment, a hero composition, a list style, a density, a type pairing, radius, and border
weight. `checkTheme` asserts WCAG AA on every pair a theme actually renders, as a test.

## Consequences
- A generated site cannot have a failing palette, because the model cannot express one.
- Two businesses on different themes do not look like the same site recolored.
- Adding a theme is a deliberate act: build tokens, pass the contrast test, render both fixtures,
  look at the screenshots. Four good themes beat twelve unreviewed ones.
- Cost: less novelty per site. Correct trade when the output is a stranger's storefront.
- One way? No. Adding a per-theme accent choice later is cheap, as long as the options are
  enumerated and contrast tested rather than free text.
