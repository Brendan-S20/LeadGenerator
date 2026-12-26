# The landing design system (sprint ll1)

**Status: built, 2026-10-01.** Owner: designer. Brendan approved it ("Build it") and it shipped in
the same sprint, uncommitted at the time of writing. Section 7 records where the build departs
from the proposal below. `docs/05-design-system.md` section 10.3 points here.

Scope: CustomerReady's own front house at the control host root (`src/app/control/_components/landing.tsx`,
`site-chrome.tsx`, `tier-ladder.tsx`, `product-surface.ts`), and by extension every control page that
shares the chrome. It is not a tenant theme and goes nowhere near `src/lib/design/` selection: nobody
picks it, nothing varies it, and ADR-0007 is untouched.

Labels follow `docs/06-conversion-standard.md`: **[M]** measured on our own render (the measurement
is named), **[I]** industry consensus, **[C]** credible correlation.

Words: none here. Growth is re-cutting the copy toward lead generation (`docs/copy-funnel-spec.md`
section 14). Every pattern below is a slot shape; the mock uses the shipped copy as a stand-in.

---

## 1. How the current landing was looked at

The 2026-09-30 build (BUILD_ID `Sm5JuPJGTGsMBAkdpbnOc`, after the last landing commit e22c5f5) was
copied with `public/` and the vendored fonts to a scratch directory outside the repo and served by
`next start` there, `DATA_BACKEND=files`, Supabase, Stripe and model keys unset, no `.env.local`.
Playwright shot it at 390x844 and 1280x800, fold, full and per section, then walked every rendered
element and tallied its computed font size, weight, family, radius, shadow and colours.

Screens: `scratchpad/ll1-landing/current/` (390 and 1280: fold, full, 14 section crops each, and
`*-inventory.json`). Section crops show the sticky header over the top edge; that is the capture,
not the page.

`scrollWidth` was exactly 390 and 1280. Page height 14333px at 390, 9978px at 1280, 14 bands.

## 2. What is inconsistent

Each item is measured on the render above unless it says it was read from source. **[M]**

1. **Type scale: 22 to 23 sizes.** Distinct computed text sizes: 23 at 390, 22 at 1280. Body copy
   alone is set at 14.5, 15, 15.5, 16 and 16.5px depending on which card it sits in. The product
   surface defines five fluid roles (`--np-display` to `--np-lead`); the landing overrides display and
   title with its own `--lp-*` clamps and sets every card's text by hand.
2. **Card headings, five treatments.** `who-kinds` system 800 at 16.5, `get-lead` system 700 at 18,
   `ls-card h3` system 700 at 21, `how-step h3` system 700 at 19, `ask-q` Archivo 800 at 19 to 22, and
   the tier name is a 13px uppercase eyebrow. Same role, five looks, two families.
3. **Eyebrows, four sizes.** 10.5px (hero tag at 390), 11px (`np-eyebrow`), 12px (`own-title`), 13px
   (`about-title`, tier names), tracked .12em or .14em.
4. **Radius: 13 literals, three tokens unused.** Source carries 2, 4, 5, 10, 12, 14, 16, 18, 20, 22,
   24, 99 and 999px. `docs/05` 10 promises "6px on inputs, 10px on buttons, 16px on cards"; the
   landing's cards are 20 and 22, its buttons 10 and 12, its icon tiles 10, 12 and 14.
5. **Shadows: 22 declarations in `landing.tsx`, 29 distinct computed.** Every card carries the lift
   shadow, so nothing on the page reads as raised relative to anything else.
6. **Colour by rgba literal.** 32 unique `rgba()` values in `landing.tsx`, 5 more in `site-chrome.tsx`.
   One role, "a rule on ink", is written as `rgba(207,224,214,a)` at seven alphas (.08, .1, .16, .18,
   .2, .22, .24). None of these pairs is in the contrast table, because they are not tokens.
7. **Buttons: four heights, two radii, two sizes.** 48px (`np-btn`), 52px (pricing), 54px (form),
   58px (hero); radius 10 or 12; label 16 or 17px.
8. **Icon tiles: three sizes.** 36px/10r (ownership card, turns-away panel), 40px/12r (refusals,
   listing note), 48px/14r (deliverables, who, listing cards). Section 10.2 says "one icon language";
   the glyph is consistent, the tile is not.
9. **Two containers.** The landing widens the header and footer rows to 1200 inside `LANDING_CSS`;
   `/samples`, `/privacy` and `/terms` load only `SITE_CHROME_CSS`, so their header row is 1120 and
   the logo moves 40px between pages (read from source).
10. **Section heads, two patterns, neither aligned.** `sec-head` puts the lead in a second column
    starting at x=672 at 1280, which lines up with no card edge below it (who: 531 and 765; listing:
    650). The other four heads (what you get, listing, how it works, ask anyone) are a title with an
    empty right half.
11. **Card soup.** Seven of 14 bands are a grid of the same bordered, shadowed, 20px card (who, what
    you get, listing, how it works, pricing, ask anyone, the founder note), plus the showcase. The
    page reads as one block repeated. Who we build for at five across gives text columns of about
    170px and four-line headings at 1280.
12. **Rhythm is one padding.** Every band is 112px top and bottom at 1280 (64 at 390) except the
    showcase (72) and the strip (64), whatever its content. A four-card row sits in a 640px band.
13. **Left edge breaks.** The hero price block is indented 20px behind a 2px rule, so at 390 the
    price starts at x=42 while every other element starts at x=20. The accent bar device appears
    three ways: a 4px left border (ladder line), a 4px inset bar (ask cards), a 2px line rule (price).
14. **The timeline is invisible.** How it works draws a dashed line behind four cards; only 16px
    stubs show in the gaps.
15. **Form and control edges fail 1.4.11.** `.np-input` and the secondary button border are
    `--np-line` on `surface`, 1.26:1, below the 3:1 a control boundary needs. The landing's form
    escapes it (surface fill on ink, 16.1:1); `/claim` and the account facts step do not (read from
    source).
16. **The disclosure renders four times** as 13px small print: hero, strip, under the ladder, footer.
    Placement is compliance's; flagged, not changed.
17. **The hero art depends on a tenant theme.** The laptop, phone and ownership card are painted in
    `THEMES.foundry` tokens, and the landing imports `THEMES`, `MOTIFS` and four specimen faces for the
    showcase. With the showcase removed, the hero art is the last thing tying the brand's look to a
    tenant theme. At 390 the three overlapping objects take 560px.
18. **Imagery: none, correctly.** No photo anywhere, no stock. Keep it (section 7).

What is consistent and should stay: one accent, the reviewed palette, Archivo 800 as the only
webfont, the 24px stroke glyph set, transform-only reveals behind `prefers-reduced-motion`, no
JavaScript, no third-party request.

## 3. The system

One rule over all of it: **a value that is not a token does not ship.** The tokens extend the
existing `--np-*` set on `:root` in `product-surface.ts`, so the landing, claim, checkout, account
and the legal pages draw from one sheet. `LANDING_CSS` keeps layout only.

### 3.1 Colour

The reviewed palette is unchanged. New tokens are solid hex, derived once, replacing every rgba
literal. [M] for each ratio: computed with the WCAG formula,
`scratchpad/ll1-landing/contrast.mjs`.

| Token | Hex | Role |
|---|---|---|
| `ink` | `#122019` | text; inverted band |
| `ink-raised` | `#202D26` | a panel on ink (was `rgba(251,250,245,.05)`) |
| `ink-tile` | `#293730` | icon tile on ink (was `rgba(207,224,214,.1)`) |
| `ink-line` | `#38463F` | rule on ink (was seven alphas) |
| `ink-edge` | `#7C8C83` | control edge on ink |
| `surface` | `#FBFAF5` | page |
| `surface-alt` | `#F1EEE4` | banded section |
| `line` | `#DCE2D8` | hairline, never a control edge |
| `edge` | `#7A877F` | **new:** input and secondary button edge |
| `accent` | `#12684C` | the one strong colour |
| `accent-strong` | `#0E5740` | **new:** primary hover |
| `accent-tint` | `#E4EBE4` | **new:** icon tile, hover wash (was `rgba(18,104,76,.09)`) |
| `accent-ink` | `#FFFFFF` | text on accent |
| `ink-muted` | `#55625B` | secondary text |
| `inverse` | `#CFE0D6` | secondary text on ink |
| `signal` | `#C7D9CE` | the motif's rings only, decorative, never text |
| `danger` | `#A3271F` | TEST MODE banner, errors |

Text pairs, all at or above 4.5:1:

| Pair | Ratio | Pair | Ratio |
|---|---|---|---|
| ink on surface | 16.12 | accent-ink on accent | 6.75 |
| ink on surface-alt | 14.51 | accent-ink on accent-strong | 8.55 |
| ink on accent-tint | 13.88 | surface on ink | 16.12 |
| ink-muted on surface | 6.12 | inverse on ink | 12.26 |
| ink-muted on surface-alt | 5.51 | surface on ink-raised | 13.72 |
| ink-muted on accent-tint | 5.27 | inverse on ink-raised | 10.44 |
| accent on surface | 6.46 | inverse on ink-tile | 9.08 |
| accent on surface-alt | 5.82 | danger on surface | 7.01 |
| accent on accent-tint | 5.56 | accent-ink on danger | 7.32 |

Control edges, 3:1 (WCAG 1.4.11): `edge` on surface 3.59, on surface-alt 3.23, on accent-tint 3.09;
`ink-edge` on ink 4.76, on ink-raised 4.05. Not used as edges: `line` on surface 1.26, `ink-line` on
ink 1.70 (structure only).

Standing rule carried from section 3 and 10: **nothing on ink is drawn in `accent`** (2.50:1 on ink,
2.12:1 on ink-raised). Buttons on ink are `surface` on `ink`.

### 3.2 Type

Two families: Archivo 800 (vendored, `/_fonts`, latin 14.4 KB, preloaded) and the system stack. No
second Archivo weight: 600 would add 13.8 KB for a role the system stack's 700 already fills.
**Archivo is for three roles only, all 24px and up: display, title, figure.** Everything else is the
system stack. That ends item 2's mixing.

| Role | 390 | 1280 | Face | Line height | Tracking |
|---|---|---|---|---|---|
| `display` | 40 | 64 | Archivo 800 | 1.02 | -0.022em |
| `title` | 30 | 44 | Archivo 800 | 1.08 | -0.018em, max 22ch |
| `figure` | 32 | 48 | Archivo 800, tabular | 1.0 | -0.02em |
| `h3` | 19 | 21 | system 700 | 1.3 | -0.005em |
| `lead` | 18 | 20 | system 400, ink-muted | 1.55 | 0, max 46ch |
| `body` | 16 | 17 | system 400 | 1.6 | 0 |
| `small` | 14 | 14 | system 400, ink-muted | 1.5 | 0 |
| `micro` | 12 | 12 | system 700, uppercase | 1.3 | +0.12em |

Eight roles replace 22 measured sizes. Clamps use `tokens.fluid` (390 to 1280). Card body is
`body`, never a size between body and small. Word spacing +0.04em on display stays: at tighter
tracking Archivo 800 closes its word spaces (10.2, seen in a screenshot). [I] for the scale, [M] for
the word spacing.

### 3.3 Space and layout

- **Step scale**: the tenant scale, 4, 8, 12, 16, 24, 32, 48, 64, 96. Nothing between steps.
- **Band padding**, by role, not one value: `band` 64 to 112 (default), `band-s` 40 to 64 (proof strip,
  a band whose content is one row), `hero` 32 to 88 top and 48 to 104 bottom.
- **Heading to content**: `head-gap` 32 to 48. **Grid gap**: `gap` 16 to 24.
- **One container**: 1200 with a 20 to 24 gutter, on every control page including the header and
  footer rows, set in `product-surface.ts`, not in `LANDING_CSS`.
- **12 column grid at 960 and up.** Spans used: 12, 7 plus 5 (hero), 6 plus 6, 4 times 3, 3 times 4.
  **No five-across grid**: five items lay out 3 plus 2 or become a ruled list.

### 3.4 Shape and depth

- Radius: `s` 8 (inputs, chips), `m` 12 (buttons, icon tiles, tag), `l` 20 (cards, panels), `pill`
  (the call shape only, see 3.5). Four values replace 13.
- Shadow: **flat by default.** `raise` (`0 1px 2px` plus `0 12px 28px -18px`, ink at .06 and .35) only
  for a card on `surface-alt`; `lift` (`0 40px 72px -36px`) only for one object that floats over the
  hero. Two shadows replace 22. Cards on `surface` are border only.

### 3.5 Components

**Buttons.** One base: 48px min height (tap target), 12px radius, system 700 16px, 1.5px border,
`:focus-visible` 3px outline at 3px offset (surface on ink), `:active` translateY(1px). Size `l` is
56px, 17px, for the hero and the final ask only.

| Variant | Fill | Text | Edge | Where |
|---|---|---|---|---|
| primary | accent, hover accent-strong | accent-ink | none | one per band, the band's ask |
| secondary | none, hover accent-tint | ink | `edge` 3.59 | a second action beside a primary |
| on-ink | surface, hover inverse | ink | none | primary on an ink band |
| secondary-on-ink | none | surface | `ink-edge` 4.76 | second action on ink |
| call | accent | accent-ink | none, **pill** | see below |

The **call** shape is a pill with the phone glyph leading. Pill means "this dials", and nothing else
on the page is a pill except the hero tag. On the landing it appears inside the hero illustration.
It becomes a live `tel:` control only if Brendan publishes an inbound number and growth and
compliance approve the words. "No sales call" is a wedge, so a phone button on our own page is a
copy and positioning decision, not a design one.

**Tag.** The micro role on a 12px-radius chip, led by the signal dot. One per page, above the hero
headline. At 390 it wraps to two lines and keeps its left edge.

**Icon tile.** One size: 44px, 12px radius, `accent-tint` fill, 24px stroke glyph in `accent`; on ink,
`ink-tile` and `inverse`. Glyphs are the existing landing set plus the trade icon set (5.2.4).

**Card.** One anatomy: tile (optional), h3, body in ink-muted, optional small meta. 24px padding (20
at 390), `l` radius, 1px `line` border, flat on surface, `raise` on surface-alt, `ink-raised` with
`ink-line` on ink. At 390 the tile sits beside the heading, not above it, so a card is as tall as its
words (kept from v3).

**Ruled list.** The alternative to a card grid: items separated by a 1px rule, tile left, text right,
no box. Used for any list whose items are one sentence (refusals, turns away).

**Field.** 48px min height, `s` radius, 1.5px `edge` border, label above in 14px 700, no placeholder.
Fixes item 15 on every control page at once.

### 3.6 Section patterns

The head is one pattern everywhere: optional eyebrow, title, optional lead, **stacked in one
left-aligned column of at most 8 spans**. No two-column head, no lead floating at x=672.

| Pattern | Structure at 1280 | At 390 | Band |
|---|---|---|---|
| **Hero** | words 7 spans, visual 5 spans; tag, display, lead, primary `l` with the price line beside it, disclosure | stacked; button full width; price under it on the same left edge; visual after the words | surface |
| **Proof strip** | lead cell 6 spans set at `figure`, up to three cells beside it, ruled by `ink-line` | lead cell full width, the rest stacked, ruled | ink, `band-s` |
| **Steps** | numbered nodes (44px ring, 2px accent, Archivo number) on one drawn rule, text under each node, **no cards** | nodes down the left, a vertical rule joins them, text right | surface-alt |
| **Comparison** | a real `<table>`: rows ruled, our column on `accent-tint` with a 3px accent top edge, marks are glyphs with visually hidden text | each row becomes a block: the row label, then one line per column with its column name | surface |
| **Pricing** | the shared ladder, three equal cards (PS5: no highlight while `mayRecommend` allows none), price at `figure`, button primary full width | stacked cards | surface-alt, cards `raise` |
| **FAQ** | head 4 spans (sticky), native `details` list 8 spans, ruled, 32px plus or minus disc | one column | surface |
| **Final ask** | words 7 spans, form 5 spans on `ink-raised`, `on-ink` button `l`, the signal rings anchored at the form's lower right | stacked, form full width | ink |

**Rhythm.** No two neighbouring bands share a tone (kept from 10.2). At most three ink bands on the
page: the strip, one mid-page band, the final ask. A band with one row of content takes `band-s`.

**Variety rule.** No more than two card-grid bands on the page. Everything else is a steps line, a
ruled list, a table, a ledger, or prose. This is section 5's "structure before color" applied to our
own page: the current page varies only the heading. [I]

### 3.7 The motif: the signal

The CustomerReady mark is a dot held inside an open C. The motif is that dot with **concentric rings
spreading from it**: a call going out from the call button. It suits "your site gets you calls"
without saying so, and it is drawn from the logo, not borrowed from a tenant theme.

- **Large use, twice a page at most:** behind the hero's phone, centred on the phone's call pill, and
  behind the final ask. CSS only: `repeating-radial-gradient` 2px rings in `signal`, 64px apart (48 at
  390), faded by a radial mask, `aria-hidden`, clipped by the band.
- **Small use:** the signal dot (8px accent with one `signal` ring) leads the hero tag. Step nodes are
  the same ring at 44px.
- **Never** a count, a caller, a notification, a "new call" toast, a call log, a ringing animation, or
  anything that reads as calls arriving. The page says "We will not promise you a ranking or a
  number of calls"; the motif shows the path to a call, never an outcome. Flagged for compliance
  alongside Q1 (a non-representational hero image kind).
- Static. No pulse animation: motion on it would read as a ringing phone, which is an outcome claim.

### 3.8 The hero visual

One phone, not a laptop and a phone and an overlapping card. It shows a tenant page **scrolled into
its content**, as a wireframe **in the product palette**, not in any theme's: a header with a plate
and a menu, a section heading bar, four service rows, a tinted panel with one trade glyph from the
icon set, and the call bar pinned at the thumb with the pill. It is the scrolled state on purpose:
section 6.1 holds the bar off a phone's first screen and `fold.browser.test.ts` enforces it, so a drawing of
a first screen with the bar on it would show something our sites never do. No words, no name, no
number, no image file, `aria-hidden`. It draws only for what a site does when the business has a
phone number. That removes the landing's last dependency on `THEMES` (item 17) and, with the
showcase, the four specimen faces. Whether FX2 reaches a text-free wireframe is still compliance's
call (10.2 flagged it). Growth's section 14 band "What your site does on a customer's phone" is the
natural second home for the same drawing at larger size; that is a layout offer, not a copy one.

### 3.9 Imagery, motion, performance

- No photograph on our own page, stock or otherwise (section 7's rule holds for us too).
- Motion: transform only, under `prefers-reduced-motion: no-preference`; cards rise on a `view()`
  timeline; nothing moves on the rings.
- One webfont file preloaded; no third-party request (INV-30 in spirit, the control host's own CSP);
  no script; styles before `<SiteHeader />` (the 0.115 CLS lesson, 10.2).
- Expected byte change: the showcase CSS and four specimen `@font-face` rules go; the token sheet
  replaces about 37 rgba literals and 22 shadows. Measure before and after with the same Lighthouse
  x3 the landing proof uses.

## 4. The mock

`scratchpad/ll1-landing/mock/index.html` (hero and how it works) and `components.html` (tokens, type,
buttons on surface and ink, cards, ruled list, field). Generated by `scratchpad/ll1-landing/build-mock.mjs`
so the clamps use the same formula as `tokens.fluid`. Archivo 800 is loaded from a local copy of the
vendored file; the page makes zero off-host requests (counted).

Screens in `scratchpad/ll1-landing/shots/`: `index-390-fold.png`, `index-390-full.png`,
`index-1280-fold.png`, `index-1280-full.png`, and the same four for `components`.

Measured on the mock [M]: `scrollWidth` exactly 390 and 1280; at 390 the button's bottom edge is at
487px and the price line ends at 551px, inside the 844px first screen; at 1280 the button sits at
594 to 650 inside 800; `document.fonts.check` true for Archivo 800.

Seen and fixed while looking at it: "Sign in" wrapped to two lines at 390 (now `nowrap`, 10px
padding); the rings centred below the call pill (now computed from the phone width); 80px of dead
air between the disclosure and the phone at 390; step paragraphs double spaced; and the phone first
drew a tenant first screen with the call bar on it, which 6.1 forbids, so it now draws the scrolled
state.

## 5. Migration (done in this order, ll1)

One writer per file, in this order, each step screenshot-proven at 390 and 1280:

1. `product-surface.ts`: the token sheet, the 1200 container, `edge` on `.np-input` and the
   secondary button, button sizes and variants. Touches claim, checkout and account; shoot those too.
2. `site-chrome.tsx`: header and footer rows on the shared container; rgba literals to tokens.
3. `landing.tsx`: delete the showcase and its imports (`THEMES`, `MOTIFS`, specimen faces,
   `showcaseVars`), the new hero visual and rings, the single head pattern, steps as a line, ruled
   lists where items are one sentence, band padding by role. Layout only; growth's section 14 copy
   lands on these slots.
4. `tier-ladder.tsx`: tokens only; its structure and PS5 behaviour stay.
5. `docs/05-design-system.md` 10.3: this document, trimmed to what shipped.

`page.test.ts` pins every rendered sentence; none of this changes a word, so it should pass
untouched.

## 6. Open, for other owners

- **Compliance:** the signal motif and the one-phone wireframe as non-representational (with Q1 and
  FX2); the call shape's use outside the illustration; whether the disclosure needs four placements.
- **Growth:** section 14's slot list against 3.6, in particular whether a comparison table is wanted
  (its rows are claims about other sellers and go through compliance, including the banned Hibu
  twelve-month line).
- **Brendan:** whether an inbound number exists at all (3.5).

## 7. As built (ll1), where it departs from the proposal

- **Token names** extend the existing set rather than renaming it: `--np-radius-s|m|l|pill` (8, 12,
  20, 999), `--np-shadow-raise|lift`, type `--np-display|title|figure|h3|lead|body|small|micro`,
  space `--np-band|band-s|head-gap|gap|wrap|gutter`, colours as in 3.1, plus `--np-surface-frost`
  (the header's 94 percent surface, kept as one named rgba because `color-mix` has no safe fallback
  there). All on `:root` in `product-surface.ts`.
- **A ninth type role, `--np-h2` 22 to 26,** for a section heading in a narrow app column (claim,
  account), where the 44px title would crowd the form. The landing uses it once, at Archivo, for the
  proof strip's three smaller cells, so Archivo's floor is 22px, not 24.
- **`.np` sets `line-height:1.6`.** It never set one, so any paragraph without its own class drew at
  the browser's `normal` (about 1.15). Found in a screenshot of the who and steps bands.
- **The ownership panel is a ledger under the hero,** full width, three columns from 900px and
  stacked below. In the phone column it would have covered the call bar the rings come from. It
  sits above the rings (`z-index:1`); without that the rings drew across it.
- **The hero art has no svg.** kk5 W1 refuses an svg inside `.hero-art`, so the call pill carries the
  signal dot instead of a phone glyph and the panel's house is a CSS `clip-path`. W1 is unchanged.
- **Rows 2 and 3 of "Checked before you see it" are gone with the showcase.** Row 2's caption ends
  "for each design" and prints five medians; row 3 counts the designs' versions. Neither stands
  without naming the designs and no replacement sentence was written, so the band carries row 4,
  the note and the date. `speedRow` still reads the record.
- **Band tones** after the showcase left: surface hero, ink strip, surface who, alt what you get,
  surface listing, alt how it works, ink checked, alt pricing, surface refusals, alt questions to
  ask, surface founder note, alt questions, ink ask. No neighbours match; three ink bands. The
  refusals moved off ink to keep the count at three.
- **Patterns used:** who we build for is a ruled ledger; what you get and listing are the two
  card-grid bands; how it works is the node line; the refusals and the questions to ask are ruled
  lists; the founder note is prose with no box (the kk10 markup and "quiet card" pins hold).
- **No call button outside the illustration.** Brendan: no CustomerReady number.
- **Not changed, flagged:** the CONFIRM wizard's own inputs (`confirm/page.tsx`,
  `confirm/details/page.tsx`) still draw `--np-line` edges at 1.26:1; they are outside this
  sprint's paths. `/samples` and `/privacy` with their flags off serve Next's default unstyled 404.

Proof (ll1 build): `scratchpad/ll1-build/shots/` (landing fold and full, 14 section crops per
width, sent state, samples and privacy flag-off, claim, account facts step, confirmed, checkout,
account active, each at 390 and 1280), `report.json` (every `scrollWidth` equal to the viewport,
0 off-host requests), `lighthouse/` (landing, mobile, three runs). [M] Rendered input edge on
`/claim`: 3.59:1, was 1.26:1.
