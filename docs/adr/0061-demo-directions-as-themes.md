# ADR-0061: The CR #43 demo directions are themes, and the hero coupon is the offer row

- Status: **Proposed** 2026-11-12, pending Brendan on the PR (needs-brendan: the visual gate of
  issue #196 acceptance 9, and migration 0064). Migration 0064 was applied to north-leads on
  Nov 12 2026 (ledger row `20261113003504 0064_site_offers_price`, verified read-only by CR Product
  on #196). The owner amount field carries the conditions of the docs/03 ruling 2026-11-12.
- Date: 2026-11-12
- Related: issue #196 (the redesign), issue #43 (the demos), issue #67 and ADR-0037 (the offer
  banner), issue #82 (stock photos on the demos), ADR-0007 (the model picks a theme id), ADR-0010
  (derived variation), ADR-0019 decision 7 (owner photo positions), INV-9, INV-29, INV-30, SG4, SG7.
- Numbering: 0061 is the next ADR number free on origin/main and across the open PRs (#203 and #189 hold 0057, #193 0058, #192 0059, #205 0060); migration 0064 follows 0059 on origin/main and 0060 to 0063 on the open PRs (0060 is #189's).

## Context
Brendan, on the Nov 11 demo shots: "these doesn't seem that shiny and kinda dull, doesn't show
personality." Product benchmarked eight enterprise and PE-backed home services sites and drew
three directions as static mockups (`.helm/design/issue-196/`). Brendan picked all three, one per
demo: A, bold local, for the plumber; B, premium and trust led, for the roofer; C, the offer hero,
for the heating shop. The scope comment asks that the directions become per-site theme or layout
choices in the template system, not one-off pages, and that C's offer render only from the
owner's own entry, hidden when empty or expired.

Three ways to build them were on the table: hand-written pages for the three demos (fast, and
exactly the "one-off pages" the scope rules out); a new layout axis beside the theme (a second
design field on `SitePlan`, which docs/05 section 8 says reverses ADR-0007 and ADR-0010 at once);
or three themes.

## Decision
1. **Each direction is a theme.** `marquee` (A), `manor` (B), `bulletin` (C) join the five in
   `src/lib/design/themes.ts`, with their own tokens, one webfont family each that is already
   vendored (Archivo, Source Serif 4, IBM Plex Sans Condensed; INV-30 unchanged), one signature,
   one depth and one brand mark each, three accents and three motifs each (ADR-0010). The model's
   design authority is still one theme id. The two trade packs allow them; the planning prompt
   describes them.
2. **A direction is what the renderer draws for a theme whose hero is `promise`, `bleed` or
   `offer`** (`src/lib/render/directions.ts`): the hero on `ink`, the trust bar folded into the
   hero as the promise row (A), the photo bled beside a solid copy panel (B), the coupon slot over
   the photo (C), the record's `responsePromise` as a ribbon above the header (C), a price board on
   the home page's services band from `priceRanges` and `priceDrivers` where the home page has no
   pricing band of its own (A, C), and two owner photo positions, work and town, on existing slot
   kinds (crew or interior beside a services or process list, exterior beside the service area).
   The five earlier themes render byte for byte as before: every branch is on the hero value.
3. **The demos switch theme in their recorded plans and nothing else.** `plan.json` names the
   theme; the recorded copy, section order and facts are untouched. The mockups' headlines were
   illustrative, and issue #196 holds that every number on the page comes from the fixture's own
   facts, so the recorded copy stands.
4. **The hero coupon is the #67 offer row, drawn in a different place.** `withOfferBanner` fills
   the hero's coupon slot when the page has one and draws the banner otherwise, per response, so
   an expired offer stops rendering on the next view with no regenerate, and a hero with no offer
   holds its layout with the slot empty. The row gains one nullable column, `price` (migration
   0064, 24 characters, "$50 off" or "from $189"), typed by the owner in /account and checked by
   `checkOfferBanner` like the text and the terms. The demo's coupon comes from
   `src/app/control/samples/_lib/offers.ts`, a fixed entry that stands in for the row, goes
   through the same date window and claims check, and is tagged "Sample offer · made up". It
   comes down after its last day on the next build.
5. **The sample call bar returns.** Issue #43 left the sticky bar off the demos while the plans'
   tap-to-call line was upcoming; #78 confirmed the line (`PHONE_EVERY_PAGE_CONFIRMED`), and
   issue #196 acceptance 2 asks for the bar at 390. A direction's bar carries the number.
6. **Three photos on a demo's home page, each listed with its Pexels URL and photographer**
   (`photos.ts`), the gate exception of issue #82 widened from the hero to the page's listed set
   and no further. Cobbanridge's gallery stays photo-free.

## What was not done, and why
- **Bulletin's headings are mixed case, not the mockup's capitals.** The Plex fallback metrics
  (INV-30 B7) are measured once per family in the case dispatch sets, and capitals are not in
  proportion to lowercase across faces, so capitals would move on the font swap. Measuring Plex in
  capitals is a follow-up with `fallback-measure.mjs`; the labels and the tag stay uppercase.
- **The mockups' saturated accents were cut darker** (sunset #F26B21 to #BC4818, brass #B08D57 to
  #7A5A2B, red #D62839 to #D02A3A) so they read as text at AA on white and on the tinted bands.
  The hero button on ink carries a surface keyline, so its edge clears 1.4.11 on every alternate.
- **No review slot, no awards, no guarantees** (SG7, SG3, INV-9). The reviews band is the existing
  sample plate.
- **The landing's Lighthouse proof row** stays on the five measured designs (`PROOF_THEME_IDS`);
  the three directions join it with the pass that measures them.

## Consequences
- A real owner on one of these themes gets the demo's composition with their own photos in the
  work and town positions and their own offer in the coupon.
- `everyPresentation()` is 216, not 135; the favicon, grain and contrast suites run over all of
  them. Every pair of the eight themes is at least seven structural choices apart.
- The sample thumbnails and `sample-shots.manifest.json` are regenerated with this PR.
