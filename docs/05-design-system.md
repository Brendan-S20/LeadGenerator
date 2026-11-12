# CustomerReady: the design standard

**Version 0.7. 2026-11-12** (issue #196: the three demo directions as themes). Was 0.6, 2026-09-29
(sprint kk: sites without photographs).

Rules added here carry the evidence labels defined in `docs/06-conversion-standard.md`: **[M]**
measured, **[C]** credible correlation, **[I]** industry consensus, **[X]** cargo cult. A rule
measured on our own rendered output is **[M]**, and the measurement is named.

Generated sites are not designed one at a time. They are assembled from a fixed system, and the
model's only design decision is which theme to use. Everything else is locked.

This document is the standard. `src/lib/design/` is its implementation.

---

## 1. Why the model does not choose colors

The first renderer let the model return hex values and one layout. Two problems followed. Every
site looked identical apart from the hue, and the colors were unvalidated, so a model in a bad
mood could produce a palette that failed contrast on a phone in daylight.

The rule now:

- **The model picks a theme id from an enum.** That is the whole of its design authority.
- **Themes are hand built, contrast tested, and version controlled.** A test asserts every theme
  passes WCAG AA on every text and background pair before it can ship.
- **Layout comes from the theme, not from the copy.** Two businesses on the same theme share
  structure. Two businesses on different themes do not look like the same site with a new hue.

This trades novelty for reliability, which is the correct trade when the output is a stranger's
storefront and nobody reviews it before it goes live.

## 2. The scale

One scale, used everywhere. Values are in `src/lib/design/tokens.ts`.

**Space.** A four point base with a modular step: 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. Nothing
between steps. Section padding is a theme choice from three densities: tight, normal, or open.

**Type.** A fluid scale clamped between mobile and desktop.

| Role | Mobile | Desktop | Use |
|---|---|---|---|
| display | 34px | 60px | one per page, the hero |
| h2 | 24px | 36px | section headings |
| h3 | 19px | 22px | card and list headings |
| body-lg | 18px | 20px | hero paragraph, lead copy |
| body | 16px | 17px | everything else |
| small | 14px | 14px | footer, captions, legal |
| eyebrow | 12px | 12px | uppercase label above a heading |

Line height: 1.05 to 1.15 on display, 1.2 on headings, 1.6 on body. Measure caps at 62 characters.
Letter spacing is negative on large type and positive on eyebrows, never on body.

**Radius.** Theme chooses one of: 0 (sharp), 4 (slight), 10 (soft), 18 (round). It applies to every
surface in that theme. Mixed radii read as an accident.

**Borders.** 1px hairline for structure, 2px or 3px for emphasis, theme chooses which it uses.

## 3. Color roles

Themes define roles, never raw colors at the point of use.

| Role | What it is |
|---|---|
| `surface` | page background |
| `surfaceAlt` | banded section background, must be distinguishable from surface |
| `ink` | primary text |
| `inkMuted` | secondary text, must pass 4.5:1 on both surface and surfaceAlt |
| `accent` | the one strong color: buttons, rules, marks |
| `accentInk` | text on accent, must pass 4.5:1 |
| `line` | hairline borders |
| `inverse` | secondary text on a band flipped onto `ink`, must pass 4.5:1 on `ink` |

A theme has exactly one accent. A second accent halves the value of the first. A theme has three
*alternates* for that one accent, derived per tenant, never combined: see section 8.

**Rule: nothing on an inverted band is drawn in `accent`. [M]** Measured across the five themes,
`accent` on `ink` runs 1.67 to 3.00, so it fails AA as text and fails 1.4.11 as a control edge in
four of five. An inverted band uses `surface` for headings and marks and `inverse` for prose.
Asserted in `src/lib/design/themes.test.ts`, which is where the pairs `checkTheme` does not
enumerate are checked.

## 4. The section catalog

The model may only emit these section kinds, and each has a fixed structure. It cannot invent a
layout, and it cannot pass raw HTML.

| Kind | Structure | Appears |
|---|---|---|
| `hero` | eyebrow, display heading, lead paragraph, primary action, optional visual | once, first |
| `services` | heading, intro, 2 to 6 items as cards or rules | any page |
| `proof` | heading, paragraph, 3 to 4 short credibility points | any page |
| `about` | heading, two paragraphs of prose | about page |
| `faq` | heading, question and answer pairs | service pages |
| `service_area` | heading, intro, list of places in columns | home, contact |
| `contact` | heading, address block, hours table, primary action | contact page |
| `cta` | heading, one line, primary action | last on a page |

Rhythm rules: a page alternates `surface` and `surfaceAlt` bands so the eye can find the joins, a
page ends with `cta`, and no two adjacent sections use the same background. (It read "`cta` or
`contact`" until 2026-09-26, when the pipeline's compose step began appending the standard close to
any page without one, so the contact page now runs contact, service area, close.)

**Rule: the method badge sits under the process band's lead paragraph. [I], Brendan's ruling
2026-09-26, audit item 10.** The named method (`methodname`, required on the home page and every
service page by the QA gate) used to sit between the heading and the lead. The lead already
introduces the method in a sentence ("We call it the Deck Check. Five steps..."), so the badge above
it named the thing before the page had said what it was, and read as a second heading. Under the
lead it labels the steps it sits on. It takes 18px from the lead and hands `--gap` on to the list.

**Rule: opening hours read the way a US customer says them. [I], Brendan's ruling 2026-09-26, audit
item 12.** "7 am to 5 pm", "7:30 am to 4:30 pm", "8 am to noon", "6 pm to midnight". Display only:
`formatHours` in the renderer rewrites the text in the contact table, and the stored fact, the
structured data and the export keep the stored value. Only an unambiguous shape is rewritten, one or
more `H:MM-H:MM` ranges on the 24 hour clock (hyphen, en dash or "to", comma separated). Minutes
are required, because "9-5" read as 24 hour time is a guess. `00:00-24:00` is "Open 24 hours".
Noon and midnight are words because "12 pm" and "12 am" are the two times US readers most often
misread. Everything else, "closed", "by appointment", an owner's own wording, renders as stored
with only its first letter raised. Pinned case by case in `html.test.ts`.

### 4.1 Band tone, and why alternation was not enough

`surface` and `surfaceAlt` are required to sit between 1.02 and 1.7 to one, which is deliberate:
a banded section should be a join, not a second page. The consequence, looked at on a phone in
September 2026, is that a nine section home page had **two** changes of value in eighteen thousand
pixels, the accent trust bar and the accent close. Every screen of the scroll was the same screen.

**Rule: one band per page flips onto `ink`. [M]** It is the `reviews` band where one exists, then
`process`, `proof`, `team`. Reviews is the default because its content is already cards drawn on
`surface`, so the flip changes only the band's own chrome and every contrast pair inside it is
unchanged. Pages with fewer than four bands stay flat: one dark band on a thin page reads as a
stripe rather than as pacing, and the thin page is the median outbound prospect.

Note what this does in a dark theme. `ironwood` has a light `ink`, so its inverted band is a cream
band with dark cards in the middle of a near black site. The rule is about changing value, not
about going darker.

**Amended 2026-09-29, sprint kk: light and dark, not one dark band. [I], Brendan's direction ("the
test website feels very bland") and a look at both fixtures at 390 and 1280.** The rhythm anchor
still picks the first dark band (reviews led, open, or close, section 8.1), and every third band
from it in both directions flips too, so a long page reads light, tint, dark, light, tint, dark.
No two dark bands are ever closer than two bands apart, the close is accent and never flips, and a
page of fewer than four bands still stays flat. `toneFor` in `html.ts`; pinned in
`src/lib/render/no-photos.test.ts`. Vandenberg's home page went from one change of value between
the trust bar and the close to three.

**Rule: use the width at 1280. [I], same direction.** From 1040px the band kinds whose content is a
list or a paragraph (services, faq, financing, warranty, availability, about, summary, insurance,
diagnostic policy, specialties, brands, and the close) set their heading in a column of its own
beside the content (`.band.side`, 5 to 7), instead of above it with the right 40 percent of the
screen empty. Grids that already use the width keep their heading above. A band with no content
under its heading does not take the side layout. The close sets its actions at the right edge.

**Rule: the inverted band is safe for every section kind, not only reviews. [M]** Which band takes
the flip is now derived per tenant (section 8), so it lands on lists, tables, prices, hours,
galleries and a call to action as well. Everything those sections draw in `accent` or in `ink`
directly on the band moves to `surface`, everything secondary moves to `inverse`, and a solid
button on the band goes to the page surface the way the closing band already does, because `accent`
on `ink` fails 1.4.11 on the control's own edge. Measured: Lighthouse caught `ironwood`'s numbered
list at **1.84:1** against its own inverted band the first time an amber accent was in play. It had
been 3.0 with the original orange, which is how it survived four sprints. The lesson is the general
one: an axis that moves a colour is also a test of every rule that assumed the old one.

### 4.2 Steps are a drawn timeline

**Rule: a `process` or `new_patient` list is an ordered timeline. [I], sprint kk.** Numbered nodes
(`accent-ink` on `accent`, the tested pair) on one rule: down the list on a phone, across it from
1040px, round nodes in the three round signatures and square in the other two. On an inverted band
the nodes and rule go to `surface`. Markup is an `<ol>`, so the order is in the document, not only
in the drawing.

### 4.3 The service area is a route, never a map

**Rule: the confirmed town list draws as stops on one line. [I], sprint kk.** `routeDiagram` in
`html.ts` reads `facts.serviceArea` in stored order and draws a schematic, like a bus route: a line
and a stop per town, the first and last filled. It is CSS and text only. There is no map provider
(INV-30 would forbid the load anyway), no pin, no centre, no distance and no compass, because a
drawn centre reads as the business's premises and a service area business may not show one. Every
town is real text in an `<ol>`, so a screen reader hears the same list the bullets used to be.
Bullets that only repeat towns on the route are dropped; any other bullet stays. Fewer than two
towns is not a route and draws nothing.

## 5. The themes

Eight: the five of the system and, since issue #196, the three direction themes of the CR #43
demos (5.4). They differ structurally, not only by color.

| Theme | For | Character |
|---|---|---|
| `ironwood` | trades, roofing, concrete, auto, marine | Industrial. A hazard bracket around the hero, notched buttons, heavy uppercase headings, safety orange on near black. |
| `harbor` | professional services, B2B, clinics | Editorial. Serif headings, numbered sections, hairline rules, one button and a rule under a word, deep navy on warm sand. |
| `foundry` | anything modern, the safe default | Soft. Pills, chips, layered shadow, a glow behind the headline, banded sections with rounded top corners, deep green on white. |
| `heritage` | long established family businesses | Traditional. A double ruled crest over a centered headline, `Est.` between two rules, cream and oxblood. |
| `dispatch` | call-out and emergency trades, service counters | Utility. Inverted header rail, a perforated edge, a framed notice, reference tables, buttons on a hard offset, petrol teal on cool paper. |
| `marquee` | breakdown trades with a response promise and prices to post | Bold and local (direction A). A navy hero with the trust bar folded in as a promise row beside a tall photo with a rotated badge, pill buttons on a hard drop, sand bands, photo cards with the price in the footer, a dark price board, burnt orange. |
| `manor` | considered replacement trades selling a finished house | Premium, trust led (direction B). A full bleed photo of a home beside a solid pine copy panel, a thin white trust band, serif headings on cream, hairline cards with a price footer, no shadow anywhere, bronze. |
| `bulletin` | seasonal breakdown trades that post an offer | Offer driven (direction C). The response promise as a ribbon over the header, a navy hero with the owner's coupon over the photo, a stats strip, dashed price cards, a numbered list beside a photo, condensed headings, signal red on ice. |

Adding a theme means: build the tokens, pass the contrast test, render both fixtures in it, and
look at the screenshots. Five good themes beat twelve unreviewed ones.

### 5.1 The axis a theme has to leave

The first four themes were compared side by side at 390px in September 2026. All four render the
same composition: a sticky bar header, then a left aligned hero of eyebrow, display heading, lead
paragraph, two stacked buttons, a hairline, a proof strip, and a tall image panel, then a full
bleed accent trust bar, then open bands. **They cluster on one axis: the composition is invariant
and type and color do all the work.** Heritage makes the boldest move in the set, inverting the
hero onto the accent, and still keeps the same vertical sequence.

That is the axis `dispatch` was built to leave. It changes what the page is made of, not what it is
colored:

- **The header is an inverted rail.** Ink across the full width, the call button on the page
  surface rather than the accent, because an accent button on ink measures 2.0:1 against its own
  background and WCAG 1.4.11 asks 3:1 for a control's edge. **[M]**
- **The hero is a framed notice, not an open band.** The copy sits in a bordered card with an
  accent top edge, and the proof line is built into the card as its footer strip. On a wide screen
  the card stays inset at 900px instead of stretching, so it reads as an object posted on the page.
- **The image slot is a strip, not a wall.** Roughly 90px on a phone. A tall photo panel is a
  promise of material the business may not have, and the median outbound prospect has four facts.
  **[I]**
- **Lists are reference tables.** One column at every width, hairline ruled, title and price band
  on the left and the answer on the right once there is room. This is the theme that puts the
  number next to the thing being priced, which is the largest single finding in `docs/10-teardowns.md`.
  **[M]**
- **Sections are marked with a filled tag, not a rule**, and the density is tight.

**Rule: a new theme must differ from every existing theme in at least seven of thirteen structural
choices: density, header, hero, list, section marker, radius, heading case, type stack, hero
inversion, graphic signature, depth language, brand lockup and hero axis. [I]** Enforced in
`src/lib/design/themes.test.ts`, which also asserts that every variant the renderer supports is
used by some theme. A variant nothing uses is dead code.

The floor was three of nine and it was too low: all five themes passed it while still reading as
one template with five palettes, which is the note that started the elevation pass. The four
dimensions added in section 5.3 are the ones visible in the first second, so they are not shared at
all: each theme owns its signature, its depth, its brand lockup, and exactly one theme leaves the
left edge.

### 5.2 The graphic signature

**Rule: every theme owns one graphic move, and the move appears three times on one scroll. [I]**
A palette is not a feel. The move shows up as the texture filling every empty photo slot, the edge
that opens the hero, and the treatment on a banded section, plus the cap on the footer. Three
sightings is roughly what it takes for a viewer to describe a thing afterwards, and being
describable afterwards is the difference between a feel and a hue. All of them are CSS gradients
and box shadows: no images, no second font, no JavaScript.

| Theme | Signature | What you would say about it |
|---|---|---|
| `ironwood` | `stencil` | A hazard rule that turns the corner and runs down the left edge of the hero, with the copy inside the bracket. Notched buttons. |
| `harbor` | `keyline` | Hairline rules and ruled paper, with the sections numbered from a CSS counter. One button; the second action is a rule under a word. |
| `foundry` | `lift` | Pill buttons, chips, a dot grid, a glow behind the headline, and banded sections with rounded top corners like a plate laid on the page. |
| `heritage` | `crest` | A monogram in a double keyline above a centered headline, with `Est.` set between two rules. The only theme that leaves the left edge. |
| `dispatch` | `ticket` | A perforated edge, a framed notice, and buttons on a hard offset that press into the page when tapped. |
| `marquee` | `badge` | A rotated dashed badge on the hero photo, a scalloped awning edge, pills on a hard drop, a dark price board with dashed rows. |
| `manor` | `roofline` | A roofline struck over the initials, one hairline lintel over the hero, hairline cards and a flat press with no shadow. |
| `bulletin` | `coupon` | A dashed coupon over the hero photo, a solid siren band, dashed price cards, a slab under every button. |

Implementation: `src/lib/design/signature.ts`. The depth languages are `cut`, `engrave`, `lift`,
`frame`, `step`, and since issue #196 `drop`, `flat` and `slab`, one per theme, because one shared
soft shadow across the themes is how a design system starts looking like a component library.

### 5.2.1 The brand lockup

**Rule: the business name is set as a mark, not a text node. [I]** A monogram plate, the name, and
the town under it, with a per theme treatment of the plate. This is the first hundred pixels of the
first phone viewport and it decides whether the page reads as a directory entry or as a business.

The name wraps to a second line rather than truncating. A business name cut off mid word is the one
thing on the page that cannot look generated.

**Rule: a header is two rows on a phone, and it is a grid. [M]** Flex wrap moves an item that does
not fit to the next line instead of shrinking it, so a brand lockup and a ten digit phone button
could not share a row: the header became three rows and 150px of an 844px screen. A two area grid
with a `minmax(0,1fr)` brand column forces the name to reflow and fixes the header at two rows.

**Rule: the serif themes set a person's name in the heading face. [I], Brendan's ruling
2026-09-26, audit item 14.** In `heritage` and `harbor`, the reviewer's name on a review card and a
person's name in a team block take the heading family and weight at the h3 card heading role
(19 to 22px). In the body sans at 14px the name was the one line on a review card that looked like
metadata, and the name is the proof. The town, job and date under it stay a caption. Which themes
qualify is read from the generic family that closes the heading stack (`headingIsSerif`), so a
sixth serif theme inherits the rule. The sans themes keep the body face: `foundry`'s heading face is
its body face, and `ironwood` and `dispatch` head in a display or condensed cut that reads as a label
at this size.

**Rule: a proof chip that would stack its label past two lines takes a row of its own. [I],
Brendan's ruling 2026-09-26, audit item 15.** In `foundry`'s chip plate at 390, "Michigan
Residential Builder" set a word to a line beside "1998" and read as a column of fragments. The
renderer estimates each cell's label at the phone chip measure (16 characters, measured) and its
value at 12, and marks a cell that exceeds either with `data-span="row"`. An attribute, not a class,
so the markup is identical across themes; only the chip theme styles it. The chips became a
flex row sized by content: they grow to close each row, so no row keeps a hole, and a marked chip
drops the 22ch label cap and goes after the chips that pair. Below 760px it takes the full row;
with desktop width it shares the row on one line, which keeps the same promise. The other four
signatures already give every cell a full row on a phone and size cells to content at width.

**Accepted: the licence appears in both the hero proof plate and the trust bar. Brendan's ruling
2026-09-26, audit item 9.** The audit recommended dropping one of the two on the home page's first
two screens. Brendan kept both, against that recommendation: the licence is the fact a homeowner
checks before letting a stranger on the roof, and he would rather it be seen twice than missed.
This is a decision, not an oversight, so future audits should not flag the repeat. The plate still
never promotes a repeat into an empty cell (the `proofStrip` comment in `html.ts`); the
licence repeat is the one accepted exception, by ruling.

### 5.2.2 Header overflow

**Rule: a column header never wraps. [M]** Measured on the rendered page. `heritage` is the only
theme with a stacked header, and its `.hbar` inherited `flex-wrap: wrap` from the bar header. A
wrapping column flex container sizes its single line to the widest item's max-content width, so
the nav stopped being a scroller and pushed the document to **556px at a 390px viewport** while the
other three measured exactly 390. Stacked headers are now `nowrap` with an explicit full width nav
and `min-width: 0`, so the overflow stays inside the scroller. The nav is centered only where it
fits, using `justify-content: safe center`, because centering an overflowing scroller puts the
first link out of reach on a phone.

Check it the same way: render, then read `document.documentElement.scrollWidth` at 390, or read the
PNG width from `npm run shots`, which is 780 at the 2x device scale factor.

**Rule: the phone nav scroller shows that it scrolls. [I], Brendan's ruling 2026-09-26, audit item
11.** The scroller hides its scrollbar, so the only hint of more links was a link cut at the edge,
and on Vandenberg "Gutters" happened to end exactly at the edge and read as the whole nav. The nav's
right edge now fades over 32px. It is a CSS mask on the nav itself, not an overlay, so it fades to
whatever the header paints (the page surface, or the rail's ink) and adds no colour pair. Where
scroll driven animation is supported the fade is tied to the nav's own scroll timeline: full at the
start, gone at the end so the last link reads whole, and absent when the links fit, because a nav
that does not scroll has an inactive timeline. Elsewhere the fade is always on and a 14px trailing
spacer (32px with the gap) lets the last link scroll clear of it; the price there is a nav that fits
sitting 16px off a centred header's axis. A leading spacer to re-centre it was tried and removed: it
indented the first link 32px on every nav that overflows, which is the common case. Scroll padding
keeps a focused link clear of the fade. The mask, the spacer and the animation all drop from 760px,
where the nav wraps. Nothing here has height: the header measured the same before and after on all
72 renders (103 to 145px by theme), and the call bar still starts below the 844px fold. No
JavaScript.

### 5.2.3 The tab icon

**Rule: every tenant site's browser tab shows the business's own mark, derived, never chosen. [I]**
The icon is the header monogram (5.2.1) redrawn on a 32 unit grid: the same initials from
`monogram`, the theme's own brand treatment (stamp, rule, plate, crest, tab), and the tenant's
resolved accent (8.1). Nothing in it is picked by a model or at runtime. Its glyph pair is
`accentInk` on `accent` for the filled marks and `accent` on `surface` for harbor and heritage, and
`checkFavicon` holds it at AA over every presentation (216 since issue #196). Implementation:
`src/lib/design/favicon.ts`.

**Rule: the icon is a same-origin path, `/_icon/v1/<theme>-<accent>-<initials>.svg`, not an inline
`data:` URI. [M]** Measured 2026-09-28 in Chromium 1194: under the tenant CSP's `img-src 'self'` a
`data:` icon is refused and logs a console error on every load, and the rendered gate (INV-29 S2)
refuses `data:` in an icon link too. Both refusals are right, so neither was loosened for an icon.
The path passes both, and on a page served with the tenant CSP it loaded with zero console errors
and no `/favicon.ico` request. The answer depends only on the path, so it reveals nothing about
whose site asked and can be cached immutably on every host; `v1` is bumped whenever the drawing
changes. The glyph is SVG text in a system face of the theme's kind, because an SVG used as an image
cannot load a webfont and embedding one would mean subsetting it, which INV-30 B2 forbids.

**Rule: the link stays off until the route ships. [M]** `renderSite` emits it only when
`FAVICON_SERVED` (or the `favicon` render option) is true. A link that
nothing answers logs a 404 as a console error on every load in Chromium, which is worse than no
link. The platform flips the constant in the same change that adds the route and its middleware
pass on every host, the way `/_fonts` passes. The INV-27 export must carry the SVG file.

**No apple-touch-icon yet. [I]** iOS home screen icons are PNG, and rasterising the initials on the
server depends on which fonts the serving function has, which nobody has checked. A PNG with
missing or substituted glyphs on a stranger's home screen is worse than the platform's default.
It waits until the rasteriser is proven on the deployed runtime.

### 5.2.4 The trade icon set

**Rule: icons are a fixed, hand drawn set, picked by a lookup table, never by the model. [I], sprint
kk.** `src/lib/design/icons.ts`: thirty line drawings on a 24 unit grid, stroke only in
`currentColor`, and one table per industry pack mapping whole words of a service name to an icon,
with the pack's own mark when nothing matches (a truck for emergency trades, a house for
replacement, a car, a tag, a document, a cross). Whole words, because substring matching reads
"proofing" as a roof and "Lawn" as law. The same table gives the trade noun the type plate sets
(7.0). Where they draw: beside each item title in a `services` or `specialties` band, as the band's
mark on a services band with no items, and cut into the type plate. Every icon is `aria-hidden`
and not focusable, beside a text label that says the same thing, and it is drawn in `accent` on the
page and `surface` on an inverted band, pairs `checkPresentation` already holds at 4.5, above the
3:1 WCAG 1.4.11 asks of a graphic. Held by `src/lib/design/icons.test.ts`.

### 5.2.5 Grain

**Rule: each signature owns one grain, drawn by inline SVG, on three grounds only. [I] for the
look, [M] for the contrast.** A flat fill is the plainest tell that a page was generated.
`src/lib/design/grain.ts`: a seeded `feTurbulence` per signature (grit for `stencil`, paper tooth
for `keyline`, soft noise for `lift`, laid lines for `crest`, carbon speck for `ticket`), drawn in
an `<svg class="grain">` on the hero, the inverted bands and the close. Not on every band: that
would be a turbulence raster the height of the page. No image, no request and no `data:` URI, so
the tenant CSP, INV-30 and the rendered gate's S2 all hold without an exception; the only `url()`
is the filter's own fragment. The grain is drawn in the text colour of its ground, so the worst
pixel moves the ground the grain's opacity toward the text. `checkPresentation` measures every
text pair on a grained ground at that worst pixel, at 4.5, over every presentation (216 since
issue #196). Measured:
`ironwood` at 0.14 put the safety accent at 3.87 on the grained hero and at 0.10 at 4.39, so it
ships at 0.08; the other four are 0.08 to 0.10. Lighthouse mobile after the change: performance
100 and accessibility 100 on both fixtures (out/kk-sites/lighthouse/).

### 5.2.6 Reveals

**Rule: motion is CSS scroll-driven, transform only, and only for a reader who has not asked for
less. [I], sprint kk.** Items, cards, jobs, people and route stops rise 28px as they enter; the
timeline and route rules draw along their length. All of it sits under
`@media screen and (prefers-reduced-motion:no-preference)` and `@supports
(animation-timeline:view())`, so where either fails, and on paper, nothing moves and nothing is
hidden. No opacity is ever animated: a half faded
glyph is a contrast failure for as long as it is half faded, and axe measures it that way. No
script (the tenant CSP is `script-src 'none'`). Measured: a pseudo-element's own `view()` timeline
stayed inactive in Chromium and held the drawn rules at scale 0, so each rule reads a named
timeline its host declares (`--kk-host`). CLS stayed 0. A full-page screenshot never scrolls, so it shows the reveals at their start; proof
stills are taken with reduced motion emulated, which is the resting state a reader sees.

### 5.3 The variant vocabulary

A theme composes from this list and may not invent outside it. Every variant here is used by a
theme, and the renderer's markup is identical across all of them: only the class changes.

| Dimension | Options | Held by |
|---|---|---|
| header | `bar`, `stacked`, `split`, `rail` | ironwood, foundry, manor and bulletin; heritage; harbor; dispatch and marquee |
| hero | `stacked`, `split`, `panel`, `card`, `promise`, `bleed`, `offer` | ironwood, harbor and foundry, heritage, dispatch, marquee, manor, bulletin |
| list | `numbered`, `rules`, `cards`, `ticks`, `table` | ironwood and bulletin, harbor, foundry, marquee and manor, heritage, dispatch |
| section marker | `none`, `accent-bar`, `double`, `tag`, `index` | foundry and manor, ironwood and marquee, heritage, dispatch and bulletin, harbor |
| density | `tight`, `normal`, `open` | dispatch, five themes, harbor and manor |
| signature | `stencil`, `keyline`, `lift`, `crest`, `ticket`, `badge`, `roofline`, `coupon` | one each, never shared |
| depth | `cut`, `engrave`, `lift`, `frame`, `step`, `drop`, `flat`, `slab` | one each, never shared |
| brand | `stamp`, `rule`, `plate`, `crest`, `tab`, `disc`, `gable`, `split` | one each, never shared |
| hero axis | `left`, `center` | seven themes, heritage |

Two files decide whether a built theme can ever be chosen, and neither belongs to the designer:
the pack allowlists in `src/lib/industry/packs.ts` and the theme descriptions in
`src/lib/prompts/site.ts`. A theme absent from both renders correctly and is never selected.

### 5.4 The directions (issue #196)

**Rule: a direction is a theme, never a page. [I], Brendan's decision Nov 11 2026 ("keep all
three: A for plumbing, B for roofing, C for HVAC"), ADR-0061.** The three CR #43 demos each run a
theme built from one of Product's directions, and a real owner on that theme gets the same
composition. The theme id is still the model's whole design authority (section 1 and 8).

What a direction adds is keyed off the theme's hero value, `promise`, `bleed` or `offer`, in
`src/lib/render/directions.ts`, so the five earlier themes are byte for byte as before:

- **The hero sits on `ink`.** Marks in `surface`, prose in `inverse`, the inverted band's own
  pairs, and `checkPresentation` measures the grained hero on that ground. The solid button keeps
  the accent and carries a `surface` keyline, so its edge clears 1.4.11 on every accent alternate
  (the accents themselves measure 2.3 to 3.4 on `ink`).
- **`promise` folds the trust bar into the hero** as the promise row under the actions, the same
  cells the band would set, and draws a rotated badge on the photo: the type plate's own trade
  word and the town, never copy.
- **`bleed` runs the photo to the viewport edge** beside a solid copy panel from 760px, the photo
  on top on a phone. The hero keeps its full screen minimum (6.1).
- **`offer` leaves a coupon slot over the photo.** The serve path fills it with the owner's #67
  offer row (ADR-0037, ADR-0061), per response, so an expired offer comes down on the next view;
  the slot is hidden when empty. The record's `responsePromise` is a ribbon above the header.
- **A price board** on the home page's services band, from `priceRanges` and `priceDrivers` through
  the pricing band's own markup, only where the home page has no pricing band of its own. Its
  label is the fixed word "Prices", like "What moves the number" under it.
- **Two owner photo positions**, work (crew or interior, beside a services or process list) and
  town (exterior, beside the service area), on ADR-0019 decision 7's once-per-page rule, and known
  to the rendered gate. No new slot id.
- **The sticky call bar carries the number** on a direction, and renders on the demos, since #78
  confirmed the plans' tap-to-call line.

The mockups' saturated accents were cut darker to read as text at AA on white and on the tinted
bands (sunset #F26B21 to #BC4818, brass #B08D57 to #7A5A2B, alert red #D62839 to #D02A3A).
Bulletin's headings are mixed case until Plex is measured in capitals (6.4, INV-30 B7). Proof:
`scripts/screenshot-samples.ts` at 390, 768 and 1280, `.helm/screenshots/issue-196/`.

## 6. Non-negotiables

1. **Mobile first.** Every theme is designed at 390px and adapted upward. The owner and their
   customers read this on a phone.
2. **A phone call is the conversion.** The number appears in the header, in the hero, and in a bar
   fixed to the bottom of the screen on mobile. Tap targets are at least 44px.
3. **No JavaScript.** Nothing on a brochure site needs it, and the performance budget is easier to
   hold when the answer is zero.
4. **One webfont family per theme, self-hosted, `font-display: swap`, one preload.** Two families is a
   second request and a second chance to shift layout. The files are the published woff2 files, byte
   for byte, vendored in `src/lib/design/fonts/` with a hash-pinned manifest and each family's
   OFL.txt, and served from the page's own origin at `/_fonts/<sha256>.woff2`. No page requests
   anything from another host on load (INV-30).
   - **A theme whose body is set in its webfont ships the family as one variable `wght` file per
     subset. [M]** Every face of a body family gates every text node, and each face that lands is a
     full relayout after first paint. Foundry on three static Inter weights measured Lighthouse
     mobile 86 to 99 (median 95.5, TBT up to 533 ms, ten runs); on the one published
     `@fontsource-variable/inter` file, 91 to 100 (median 100, nine runs). Source:
     `out/fonts-fix/lighthouse/`, sprint ii. Pinned by `fonts/manifest.test.ts`.
   - **Every stack names a metric-matched local fallback right after the webfont. [M]**
     `<theme> fallback arial|roboto|times`, declared with `local()` only (no request, no font byte
     touched), scaled with `size-adjust` and pinned with `ascent-override`, `descent-override` and
     `line-gap-override`. The values are measured in Chromium against real site copy by
     `src/lib/design/fonts/fallback-measure.mjs`, which writes `fonts/fallback.ts`; re-run it when a
     theme changes a family, a weight or its type scale. With fonts held 1.5 s, boxes that move on
     the swap fell from 23 to 32 per home page to 0 in ironwood, heritage and dispatch, and foundry's
     first screen stopped moving (28.8px to 0). Two strings within 1% of their line width still
     rewrap. Source: `out/fonts-fix/swap.log`. The fallback family is never named for the webfont,
     because Plex and Lora are Reserved Font Names.
   - **Text asks a webfont only for weights the theme ships.** A missing weight is drawn with the
     nearest face and differs by browser. Probe: `out/fonts-fix/weights.mjs`.
5. **WCAG AA or it does not ship.** Enforced by test, not by review.
6. **Image slots degrade honestly.** Until real photography exists, a slot renders as a designed
   panel, never a stock photo of a stranger's house. The visitor is deciding whether these are real
   people who will show up. The stock atmosphere band (section 12) is not an image slot and never
   stands in for one.
7. **A control has a focus state and a pressed state.** `:focus-visible` is a 3px accent outline at
   3px offset, recoloured on inverted, accent and rail ground so it never lands accent on accent.
   Pressed is the theme's own depth language. This is the layer where "basic" lives.
8. **The preview notice is one line of chrome, at most two rows at 390.** It is the first bar a
   cold prospect sees and it is not the pitch. Wording is growth's, adopted 2026-09-21: the eyebrow
   carries the attribution, "CUSTOMERREADY PREVIEW", and the body names who holds the switch, "Not
   live yet. It goes live when you say so." The word "Preview" is visible disclosure and does not
   come out; the dot alone is not disclosure. Measured at 390 in all five themes: **two rows,
   50.2px**, where the previous wording ran to three.

### 6.1 The call bar never covers the first screen

**Rule: at a stock 390x844 load, no fold content may intersect the call bar. [M]** Measured with
`getBoundingClientRect` against the bar's box in all five themes, not eyeballed.

It used to be `position: fixed`, and it clipped something in **all five** themes: a proof cell in
four of them and heritage's outlined call button in the fifth. The obvious fix does not work, and
this is worth recording so nobody tries it again: **the offending boxes are mid hero, so their
position is set by the content above them, not below.** No amount of bottom padding, scroll margin
or safe area on the hero moves them. Harbor's proof plate is 205px starting at 666.8 and would need
93px of savings above it to clear a bar top at 778.4; tightening every margin in the phone hero
yields about 57px. It cannot be nudged, and nudging it per theme would only hold until a business
turned up with a longer licence number.

What ships instead is structural:

- The bar is **`position: sticky`, not `fixed`**, and it is the last child of `.tail`, the block
  that begins where the hero ends. A sticky box cannot be pulled above its containing block, so
  while the hero fills the screen the bar is clamped off screen and **cannot** enter the first
  viewport. It pins to the bottom as soon as the reader scrolls into the content, which is where it
  was always earning its place, and it releases at the end of the content, so it no longer sits on
  the footer either.
- The hero carries `min-height: calc(100svh - var(--callbar-h))` on a phone, which is what
  guarantees the clamp holds for a business with four facts as well as one with material. **It
  holds only while the header, with the preview notice when there is one, is at least as tall as
  the call bar.** That is a test, not a sentence: see below.
- A short hero is **centered, not top aligned**. Top aligning a 300px hero inside a 778px box is a
  void with a button in it, which is worse than the overlap the rule exists to prevent.

**The rule is a standing test: `src/lib/render/fold.test.ts`, in the default suite. [M]** It loads
both fixtures, every page, in all five themes and all three hero motifs of each, without the notice
(the harder case), the home page with it and again with owner photos filled, 165 loads in Chromium
at 390x844 with the theme fonts served from the page's own origin. Every load must show zero
elements on the first screen intersecting the bar's box, the bar wholly below the first screen,
the header plus notice at least the bar's height, the bar pinned to the bottom (or released at the
end of a short page) once scrolled into the content, and no horizontal overflow. Four planted
regressions (a fixed bar, a 40px header, a bar that is not sticky, an overflowing footer) turn it
red. Measured 2026-09-28: thinnest clearance of header over bar 37.4px. A change that fails it is
a design problem to solve, not a threshold to move.

Rules 2 and 3 are unaffected: the number is still in the header, still in the hero, and still in a
bar fixed to the bottom of the screen for the whole scroll. What changed is that it no longer
covers the first screen, where two tap-to-call targets already sit.

### 6.2 The reviews section renders from the proof feed alone

**Rule: the reviews section has no content of its own. It renders only `proof.reviews`, and never a
section's own data. [M]** Held by `src/lib/render/html.test.ts`.

This is the visual half of the 10l ruling: a model may never author review content for a real
business, an author, a town, a rating, a body, attributed to a customer who did not write it.
`Section.reviews` is retired from the schema; a section of kind `reviews` survives only as a
placement marker, its heading and eyebrow are ordinary WRITE copy, and its body is filled entirely
at render time from the `ProofFeed`. The renderer does not know or care which surface it is
rendering for. The QA gate decides which provenance may reach which surface (INV-22: preview may
show `invented_composite` or `owner_supplied`, publish may show `owner_supplied` or `gbp_live`,
never `invented_composite`); the renderer draws whatever the feed it was handed carries.

**Rule: the renderer attributes a rating, a count or a profile link to Google only when the proof
feed declares that content `gbp_live`. [M]** Held by `src/lib/render/html.test.ts`.

The schema learned to declare review provenance (INV-22) and the template was quietly re-creating
the mislabel that work had removed: it printed "87 Google reviews" in the hero plate and "4.7 from
87 Google reviews" over the reviews section from a fixture aggregate that declares itself
`invented_composite`. Presentation can assert a fact as loudly as data can, so the attribution is
now a function of provenance, in one helper both spots call:

| `aggregateProvenance` | Hero plate cell | Reviews summary line |
|---|---|---|
| `gbp_live` | `4.7 ★` over `87 GOOGLE REVIEWS` | `★ 4.7 from 87 Google reviews`, plus the profile link |
| `owner_supplied` | `4.7 ★` over `87 REVIEWS, OWNER REPORTED` | `★ 4.7 from 87 reviews, as reported by the owner` |
| `invented_composite`, or absent | no cell | no line |

Relabelling to a bare "87 reviews" was rejected. It keeps the whole measurement claim about a real
business and drops only the part a reader could have checked, which is the wrong half to drop. The
"Read them on Google" link follows the reviews actually on the page, not the feed, because under
text we wrote it invites the reader to go and check something that is not there.

The dropped cell is **not** backfilled. The obvious filler, the confirmed jobs figure, is what the
trust bar one screen below already carries, and the same number twice under two labels reads as a
template stutter. The plate is a grid of content sized cells, so two cells close up. One follow up
came out of looking at it: `stencil` is the only signature that draws a closed box around the
plate, and at 1280 a two cell plate left an empty right hand third inside that box, so it now
sizes to its cells. The other four hug already, chip up, or draw a rule meant to span the measure.

#### 6.2.1 The reviews empty state

A real prospect's preview carries no review data at all on day one: no Business Profile connected,
nothing typed in by hand. `bare-listing`, the four-fact fixture, is the honest case; it does not
even carry a reviews section in its plan, because a four-fact business has nothing to review yet
either. The question is what the reviews band shows when the pack calls for one and the feed has
nothing.

**Decision: a designed plate in preview, addressed to the owner, and nothing at all everywhere
else.** Two things were weighed against each other:

- **Nothing.** The band's heading and eyebrow still render, since those are the pack's own copy
  and not review content; the body underneath is empty, which is what already happens today for a
  populated feed with no attributable aggregate. Structurally free: no new component, no new
  contrast surface to test.
- **A plate**, in the voice already used for an empty photo slot: named, addressed to the owner,
  telling them what fills the gap. This was chosen. A heading over an empty band read the same way
  the eight grey photo rectangles did before the photo slot redesign: like a page whose content
  failed to load, not a page that is honestly incomplete. The plate turns that gap into the same
  kind of instruction the photo slots already give, in the same dashed, "waiting" visual language
  the after photo already carries. Unlike a gallery item, there is no real job to frame around zero
  reviews, so this is one plate, not a row of empty cards standing in for reviews that do not exist.

The plate renders only when `previewBanner` is true. Off the preview, on a page a real customer
reads, the empty case renders nothing, the same as the "nothing" option above: instructional copy
written to the owner has no business on the page their customers see. If a published site somehow
reaches this state, that is a publish-gate question, not a rendering one; the renderer's job is not
to paper over it with copy that misrepresents what is on the page.

Band rhythm holds under both branches. In preview, the band with the plate is exactly as tall and
as present as a band with real reviews, so `toneFor`'s alternation and the rhythm axis's band
selection see the same section they always did; nothing in either is aware the content underneath
is a placeholder. Off preview, the empty band was already the pre-existing behavior for a populated
feed with no nameable aggregate, so no new pacing case was introduced.

## 7.0 The type plate

**Rule: a hero with no photograph is a sign, not an empty panel. [I], sprint kk.** The trade and
the town, set large in the theme's heading face on the accent, with the trade's icon (5.2.4) cut
in where the monogram used to be, and lettered in the theme's signature: a hazard band for
`stencil`, a dateline under a hairline for `keyline`, a pill for `lift`, an engraved card with the
town between rules for `crest` (on the page surface, since that hero is itself on the accent), and
a one line docket in the strip for `ticket`. Nothing on it is new copy or a new fact: the trade
word is the lookup table's noun for the first confirmed service that names a trade ("Roofing" for
"Roof replacement"), else the first confirmed service name if it fits a sign (24 characters), else
nothing; on a service page it is that page's own service; the town is `city, region`. Where the
hero's eyebrow already carries the town, the plate drops it. It prints no phone number: the count
stays header, hero and bar (docs/06), measured equal on all 35 fixture pages before and after.

A hero **with** a photo slot draws the plate in the slot until the owner's photo arrives, and in a
preview the plate still names the photo it is waiting for. A hero **without** one is the lean
case, the median prospect: the plate is drawn anyway, which fills the empty right half at 1280, and
on a phone it leads and grows into the first screen, which answers the note that used to close
section 11 ("roughly 280px of empty above the business name at 390"). The lean hero keeps 150px of
bottom padding on a phone so the plate only grows into what is above the fold and the call button
stays on the first screen with the notice on; `dispatch` keeps its notice card first and lets the
strip under it take the room, because its strip is not a wall. The fold test (6.1) passes with it
in all five themes and every motif.

## 7. The empty photo slot

Real photography is still the largest gap in how these sites look, so the state that matters most
is the empty one. The rule until then:

**Rule: no placeholder pile-up. With no owner photographs, a gallery draws one plate at most, and
only in a preview; every job is a text card. [I], sprint kk, Brendan: "the images are still not
populating".** Four empty before and after frames in a row read as four broken images, however
well each frame is drawn. The gallery now draws one waiting plate, addressed to the owner, and the
jobs beside it (from 1040px) or under it as cards: town, scope and date, each read from
`facts.gallery`, never from the plan. A plan entry the record does not carry is dropped, not drawn
(INV-9). A published page with no photographs draws no frame at all, only the cards. When the
owner's pair arrives it takes the plate's place and the first job's card goes, for the reason in
7.1. The bullets below describe the one plate.

**Rule: an empty slot is a drawn panel, and in a preview it names the photograph that belongs in
it, in the owner's words. [I]** A gallery of grey rectangles reads as a page whose images failed to
load, and a failed image on the first thing a stranger ever sees from us is worse than no photo at
all. What ships instead:

- A before and after pair is **one framed plate split down the middle**, not two empty boxes:
  hairline frame, a register mark in opposite corners, a dashed fold between the halves, a labelled
  tag plate on each side, and the theme's own texture as the fill.
- The job around it is real. Caption, town and date are confirmed facts, so the only thing missing
  is the picture.
- One line under the plate names the two photographs, pulled from the asks in
  `src/lib/photos/slots.ts` so the preview and the upload page say the same words. It renders only
  when `previewBanner` is on, because it is written to the owner, not to their customer.
- The hero slot is the same idea at a larger size: texture, the monogram cut into it, and a plate
  naming the photograph.

When the real photograph arrives it drops in behind all of this without a layout change.

### 7.1 The filled photo slot

ADR-0019 slice B (4a549f8). An approved owner photograph reaches the renderer as
`RenderInput.ownerPhotos`, a map from owner `SlotKind` to `OwnerPhotoRender`
(`src/lib/photos/owner.ts`), which the promote builds from approved `media` rows. The renderer
looks nothing up and chooses nothing. Where each kind draws is fixed per pack in
`src/lib/design/owner-positions.ts`, and anything it cannot draw honestly draws the plate.

**Rule: a filled slot is the plate's own box with the photograph in it, and nothing else on the
page moves. [I]** Held by `src/lib/render/html.test.ts`.

- **Four positions, each an object that already existed.** The hero panel, taking the pack's
  own hero kinds in order, first present wins (`hero`, then `crew` for the two trades packs;
  `hero`, `interior`, `exterior` for auto, showroom and professional; `hero`, `crew`, `interior`
  for medical). Which kind actually fills each position, per pack, is the table in 7.2.
  The first before and after frame, both halves or neither. One wide crew photo over the people
  grid in a `team` or `bios` band. One place photo beside the address in a `contact`, `showroom`
  or `office` band. `person` and `product` have no position: the owner is asked for "a photo of
  you" without saying which name in the people list that is, and drawing it beside a name would
  be the renderer asserting an identity (INV-9). Recorded as a follow-up, not guessed.
- **Once per page.** `OwnerPhotoPage` is built per page and read in document order: the hero
  takes first, and a kind it used is skipped further down. On a page with no hero panel the same
  photo is free for its own band, so the crew photo is the hero on the home page and the team
  photo on about, never both on one scroll.
- **Plates stay for empty slots.** No map, an empty map, a kind with no position, or a refused
  photo leaves the page byte for byte what it was before owner photos existed, pinned over home,
  about and contact. A photo under its position's floor counts as refused (7.2).
  `ownerPhotoProblem` refuses a variant path that is not
  `/_media/<mediaId>/<width>.<format>`, AVIF and WebP sets carrying different widths, a missing
  640, an unknown width, an empty alt, a missing intrinsic size, and a photo keyed under a kind it
  was not asked for, so a crew photo can never draw as a before shot. The refusal is quiet on
  purpose: the plate is always a safe answer and a half-drawn photo never is. The loud check for
  an off-origin image is the QA gate's (S2). The owner photo rules are emitted only on a page
  that draws one.
- **Variants and `srcset`.** `<picture>`, an AVIF source then a WebP source, carrying every width
  the approval made: 640, 1280 and 1920, never wider than the master, so a 1600px master has no
  1920; the 640 is always there because the upload floor is a 720px short edge. The fallback
  `<img>` is the 1280 WebP, or the widest present. `width` and `height` come from the master so
  the box is reserved before a byte arrives, and `decoding="async"`. `sizes` is per position,
  read off the stylesheet's own measures: the hero per hero layout (1100px stacked, 780px panel,
  510px or 45vw split, 900px card, full width less the gutters below each), each gallery half 275px,
  25vw or 50vw, the crew photo 1100px, the place photo 540px or 46vw.
- **Only the hero loads eagerly.** The hero is `loading="eager" fetchpriority="high"`; every other
  owner photo is `loading="lazy"` and never carries `fetchpriority`. With every slot filled the
  home page draws four images, one high priority and three lazy (test-pinned). The stated reason
  is desktop, where the hero panel sits in the first viewport and is the largest paint. At 390 in
  `ironwood` the stacked hero puts the panel under the buttons and the proof strip, below the
  first screen (`out/screenshots/vandenberg-roofing-ironwood-photos-full/index-fold.png`), so on a
  phone the eager fetch is paid for desktop's largest paint. Lighthouse has not been run with
  photos in place; that measurement decides whether this stays.
- **Aspect is fixed per position, and the photo covers it from the centre.** A focal point is a
  Phase 2 operator field. The boxes, phone then from 760px:

  | Position | Phone | From 760 |
  |---|---|---|
  | hero, `stacked` | 3:2 | 2:1 |
  | hero, `panel` | 3:2 | 16:9 |
  | hero, `split` | 3:2 | 5:4 |
  | hero, `card` | 2:1 | 5:2 |
  | gallery, each half | 4:3, the plate's own `.shot` box | 4:3 |
  | crew, team band | 3:2 | 2:1 |
  | place, beside the address | 3:2, at most 540px wide | 3:2 |

  The split column stays landscape because ADR-0019's hero floor is 1.2 to 2.0 wide; a portrait
  box would throw away half of every hero photo, and 5:4 keeps at least 83 percent of the width
  of a 3:2 source.
- **The frame is the theme's, and nothing is set on a photo.** Radius, the notched corner, the
  motif's ring and the inverted hero's border land on the photo unchanged, because they are rules
  on the box rather than on the plate inside it. The box paints `surface-alt` until the bytes
  arrive; in an inverted band the photo's hairline goes transparent. A filled hero drops the
  name, the monogram, the ask and the plate's `role="img"` label: they were standing in for the
  photograph, and text over an image nobody has seen would need a contrast proof per theme, which
  is why the stock band carries none either. A filled pair drops the register marks and draws its
  fold as a solid `line` rule. The one text left on a filled slot is the Before and After tag,
  which paints its own `surface` plate with a `line` border, the pair the empty frame already
  used. No colour pair is added, so `checkPresentation` needs no new row.
- **No credit, and not proof.** An owner photo is the owner's own, so it names no photographer
  and links nowhere. Since 2026-09-26 the stock band carries no visible credit either (section
  12). Nothing
  from an owner photo reaches the head, `og:image` or the JSON-LD (test-pinned, and the promote's
  owner image rule checks it again on the rebuilt site).

**Rule: a filled before and after pair drops its frame's caption, town and date. [I], INV-9
adjacent.** The pair takes the first frame in pack order and renders as `<figure class="job
filled">` with no `<figcaption>`. The caption, town and date on that frame describe a confirmed
job from `business_facts`. The two photos were asked for as a before and an after, not as that
job, and nobody confirmed they show it. Printed under the caption, they would state that these
photographs are that job in that town on that date, a fact nothing on record supports. Two
unlabelled photos of a real job are honest; the same photos with a borrowed caption are a claim.
The frames still waiting keep their plates and their captions, and in preview the owner's note
under the grid stays while any frame waits. Half a pair never renders, because half a pair is
not proof (`readiness`): `OwnerPhotoPage.pair()` returns both halves or nothing, and a refused
half refuses the pair. Only one pair can render today: the map is keyed by `SlotKind`, so a
second and third pair wait on slot-id keys (the ADR-0021 owner-layout addendum, item 4). Which
pair: the one already served keeps its place, else the first complete pair in pack order
(`buildOwnerMap` in `src/app/_lib/photos/promote.ts`). Both halves always come from one job's slot
pair, because a before from one job beside an after from another is a false claim.

**Rule: alt text is the media record's, verbatim, and never a model's. [I], INV-9 and ADR-0019
decision 5.** The upload writes it from `ownerAltText` in `src/app/_lib/photos/alt.ts`: the
display name and a fixed phrase per slot kind ("Vandenberg Roofing crew on a job", "Vandenberg
Roofing job before the work began"; the owner slot says "owner"). It names what the slot asked
for, not what the frame contains, and the review that approves the photo is what confirms it
true. The promote copies the row's `altText` into `OwnerPhotoRender.alt` and the renderer escapes
and prints it; an empty alt refuses the photo and the plate renders. No model sees the photo and
no model writes about it. The slice B contract allows operator-written text on the row, but no
operator edit path exists yet, so today every owner alt is the template.

**Two things on this page are called `alt`. [I]** The attribute above is text for a screen
reader. `.band.alt` is the tinted band tone from 4.1. The audit fix to the closing band (f3dc5db)
is about the second: the `cta` band never takes the `alt` tone whatever its parity, because the
close is accent, and in `foundry` the lifted plate's rounded corners landed on it on some pages
and not others ("never tints the closing band" in `html.test.ts`). `closesHero` is motif data
beside it: `banner` and `ribbon` draw the edge along the bottom of the hero, so the first tinted
band skips its own copy of the stripe 1px lower. Neither rule touches alt text. No owner position
sits in the closing band or in the owner block (section 9), so neither carries an image or an alt
attribute at all.

Proof, from the slice B build: the 35 fixture renders in five themes byte identical to before
(sha256); 18 renders with synthetic photos through `gateRenderedSite` and `checkPresentation`,
0 findings; 78 pages at 390 and 1280 with `scrollWidth` exactly 390 and 1280 on all, 234 PNGs in
`out/screenshots/*-photos-full`, `*-photos-none` and `*-photos-crewonly`, both fixtures. The
synthetic photos are gradient JPEGs with no people in them, so the crops above have not yet been
judged on a real photograph. The first real owner photo is that test.

### 7.2 Slot kinds per pack, floors, and the line between owner and stock

**Which asked photo fills which position. [I], ADR-0019 decision 7.** Derived from `SLOTS` in
`src/lib/photos/slots.ts` and `OWNER_POSITIONS`; the map is fixed data and the model never sees it.
"Once per page" (7.1) applies throughout: a kind the hero took is skipped by the team or place band
on that page, and is free for its own band on a page with no hero panel.

| Pack | Hero panel | Gallery pair | Team band | Place band | Asked, never drawn |
|---|---|---|---|---|---|
| `trades_replacement` | `crew` (no hero ask) | one of three job pairs | `crew` | none asked | `owner` |
| `trades_emergency` | `hero` (the truck) | none asked | `crew` | none asked | `owner` |
| `auto_marine` | `interior` (bays), else `exterior` | none asked | none asked | `exterior`, else `interior` | `tech1`, `tech2`, `inspection`, `owner` |
| `showroom_retail` | `interior` (`showroom1`), else `exterior` | none asked | none asked | `exterior`, else `interior` | `showroom2`, `installed1`, `owner` |
| `professional_b2b` | `interior` (office), else `exterior` | none asked | none asked | `exterior`, else `interior` | `person1` |
| `medical_dental` | `crew` (team), else `interior` | none asked | `crew` | `interior` (reception), else `exterior` | `doctor`, `room` |

"Asked, never drawn" is two causes. `person` and `product` have no position (7.1). A second slot of
a kind already filled (`showroom2`, `room`, a second or third job pair) loses to the first in pack
order, or to the one already served, because the map holds one photo per kind (ADR-0021 addendum,
item 4). The cost is sharpest in `professional_b2b` and `medical_dental`, where the person is the
photo the pack's own coaching calls the most important, and it has nowhere to go.

**Rule: a photo under its position's floor is refused, exactly like a broken one. [I], ADR-0019
decision 7.** Checked on the master's intrinsic size in `OwnerPhotoPage`
(`src/lib/design/owner-positions.ts`, `OWNER_FLOORS`) since 2026-09-27; before that, operator
review was the only check.

| Position | Floor | Why |
|---|---|---|
| hero | long edge at least 1600px, width over height 1.2 to 2.0 inclusive | every hero box is landscape, 3:2 to 5:2; by arithmetic a 720 by 1400 portrait keeps a third of its height in the 3:2 phone box |
| gallery pair | each half long edge at least 1000px, both halves the same orientation | both halves crop into the same 4:3 box, so a landscape before and a portrait after stop matching |
| team, place | none past the upload's 720px short edge | the upload refuses anything under it (`OWNER_MIN_SHORT_EDGE`, ADR-0019 decision 3) |
| people | short edge at least 720px, portrait or square | `peopleFloorProblem`, for the first `person` position; none exists yet |

A hero under its floor does what a refused photo does: the position tries the pack's next hero
kind, and if none qualifies it draws the plate, which in preview still names the photo it asked for.
The kind stays unused, so a crew photo too small for the hero still draws over the people grid in
the team band on the same page. A pair where either half fails renders neither, and every frame
keeps its plate and caption. The people floor is not the team band's: that box is 3:2 or 2:1 and a
crew photo is a wide shot. Held by `src/lib/design/owner-positions.test.ts` on synthetic dimensions
only (U6), five mutations caught. Looked at: `out/screenshots/vandenberg-roofing-ironwood-herofloor-fail/`
(a 1400 by 900 crew photo: plate in the hero, the photo in the team band, 390 and 1280) beside
`-herofloor-pass/` (2400 by 1600: the photo in the hero, none in the team band, once per page).

**Rule: an owner photo and a stock photo never share a position, in either direction. [I], INV-29
bound 1 and section 12.** They arrive on two inputs (`RenderInput.ownerPhotos`, `RenderInput.stock`),
place from two maps (`OWNER_POSITIONS`, `STOCK_POSITIONS`) and draw through two components
(`ownerPicture` in the four owner positions, `atmosphereBand` between two sections). An empty owner
slot draws its plate, never stock, and an owner photo never fills the atmosphere band. Held three
ways: the `source` discriminant, under which a `StockImage` does not type as an `OwnerPlacement`,
and the `stock:` slot prefix no owner slot id may begin with (`src/lib/photos/stock.test.ts`); the
QA gate's `INV-29 S5 stock-in-owner-slot` (`src/lib/pipeline/qa-stock.ts`); and the promote's
`ownerImageFindings`, which blocks an `<img>` or `<source>` under `/_media` that is neither placed
stock nor in the approved owner map, a variant the approval did not make, and an owner alt that is
not the row's. That scan is narrower than "any image" (pipeline-engineer's review, JOURNAL
2026-09-27); it holds today because the renderer draws owner photos only inside `<picture>`.
What else differs is in the 7.1 bullets and ADR-0021's addendum: no credit and no XMP on an owner
photo, a variant set that may stop short of 1920, and the hero as the one eager image, where the
stock band is always lazy and late in the scroll. Neither kind reaches `og:image` or the JSON-LD.

## 8. Derived per business variation

Five themes is a ceiling. A pack allows about three of them, so two roofers in the same town have
close to a one in three chance of receiving what reads as the same site with a different name in
it, and the preview *is* the cold email. ADR-0010 answers that without giving the model a second
design decision: variation is not chosen by anyone, it is **derived** from the tenant's own
identity, selecting from sets that were hand built and contrast tested before they entered the
code. `src/lib/design/variation.ts` holds the sets, `src/lib/design/derive.ts` holds the function.

**Rule: the model's design authority is still exactly one theme id. [I]** Nothing in this section
changes that, and a pull request adding a second design field to `SitePlan` reverses ADR-0007 and
ADR-0010 at once.

### 8.1 The three axes

| Axis | Per theme | What it moves | Verified by |
|---|---|---|---|
| `accent` | 3 | The one accent, and the ink that sits on it | `checkPresentation`, analytic, over the full cross product |
| `motif` | 3 | The composition of the first screen: where the signature edge runs, what fills an empty photo panel, where the monogram sits in it | one render at 390 and 1280 per option per theme |
| `rhythm` | 3 | Which band flips onto `ink`, and which parity of band is tinted | the band tone rule in 4.1, plus one render |

That is 27 presentations per theme and **216 in the system** (135 before issue #196's three
direction themes), of which nine per theme are distinct
above the fold, since `rhythm` lives below it. Against three presentations per pack before.

**Rule: an accent alternate is a single accent from the theme's own world, not a hue rotation. [I]**
`ironwood` gets the other two liveries you see on a work site, safety orange, hi-vis amber and a
marine cyan. `harbor` gets the two other colours a serif on sand has been set in for a century,
navy, pine and umber. The test is whether it reads as the same theme on a different day. A colour
that does not is a sixth theme that skipped the seven of thirteen rule.

**Rule: a motif is a composition, not a parameter. [M]** The first cut of this feature shipped two
motifs per theme. Rendered at 390 under three seeds and looked at, the pair that shared a motif and
differed only in accent read as one page with the hue changed, which is exactly the charge this
feature exists to answer, and with two motifs half of all pairs share one. Three is what puts the
first screen at roughly one in thirty per pack, which is the number ADR-0010 committed to. Every
option carries a one sentence note in the source saying what the move *is*; an option that cannot
be described in a sentence is a parameter sweep and does not ship.

### 8.1.1 The accent pack filter

**Rule: derivation draws the accent only from the accents built for the tenant's pack. [I], sprint
kk.** An `AccentOption` may name `packs`; derivation (`derivePresentation(seed, theme, pack)`)
runs rendezvous over `accentIdsFor(theme, pack)`, the options that admit the pack. Today two
options are narrowed: `foundry` rose, built for the consumer end, derives only for
`showroom_retail` and `medical_dental` (on Vandenberg Roofing it read as a salon), and `ironwood`
marine cyan only for `auto_marine`. The theme's default is never filtered out, and a filter that
would leave fewer than two options is not applied, so every pack keeps a choice and a theme
rendered outside its pack's allowlist still renders.

It is still deterministic and still rendezvous (8.3): a tenant whose unfiltered pick survives the
filter keeps it exactly, and only the holders of a filtered option move, onto their next highest.
The filter narrows derivation only; `resolvePresentation` resolves a pinned record against the full
set, so no stored site changes (INV-20), and a caller with no pack derives exactly what it always
did, which is why the golden table did not move. Nothing is chosen by a model: the pack is the
plan's `pack`, already decided by the pipeline. Held by `src/lib/design/grain-accents.test.ts`
over 2000 seeds, every theme and every pack.

### 8.2 What variation may never touch

**Rule: no axis touches the nine structural signature dimensions. [I]** Density, header, hero, list
style, section marker, radius, heading case, type stack and hero inversion are theme identity, and
the seven of thirteen separation rule in 5.1 depends on them staying at theme level: if a variation
axis reached one of them, that test would keep passing while measuring nothing. This is a
compile error, not a review note. `SIGNATURE_DIMENSIONS` and an `Extract` guard in
`src/lib/design/variation.ts` make an axis that names one of them fail to typecheck, and a test
asserts that no motif's CSS declares a custom property or sets type on anything but the two drawn
monograms, which are graphics rather than text.

**Type is not an axis, and this departs from ADR-0010's table.** The ADR lists a type alternate as
ship-first while its own decision 3, and INV-19, name the type stack among the nine that variation
may never touch. Both cannot hold. Design's position is that the invariant is right: the heading
family is the loudest carrier of theme identity in the set, so `harbor` in a different serif is not
`harbor` on a different day. Raised for the queen and the compliance officer; not resolved here.

### 8.3 Selection, and why not a modulus

**Rule: rendezvous, never `hash(seed) % n`. [M]** The option is the one maximizing
`hash(seed + ":" + axisId + ":" + optionId)`. With a modulus, appending a fourth accent reshuffles
every existing tenant. With rendezvous, appending moves about one tenant in four and moves them
only *onto the new option*, and retiring one moves only that option's holders. Both halves are
asserted in `src/lib/design/variation.test.ts` over two thousand synthetic seeds, alongside a
distribution test that keeps every option between half and double its fair share over three
thousand, measured at 32 to 35 percent on every axis of every theme.

A **golden table** in the same file pins the resolved presentation for fifteen named slugs. It is
not a snapshot of an implementation detail: every row is a site a real tenant would be looking at,
so a diff there is a fleet-wide restyle that somebody has to agree to. If it fails, the question is
not "what are the new values", it is "who agreed that existing customers' sites change".

### 8.4 Pinning

The renderer consumes a **resolved presentation record**, it never derives one. Derivation happens
once, at preview; at publish the record is written to the site row and reused on every
regeneration. An unknown option id falls back to the theme's default, per axis, so retiring an
option needs no migration and a pinned record naming a removed option renders the theme as designed
rather than a broken page. INV-20. The database half is Phase 2; the renderer half is done and
tested.

## 9. The owner block, the claim path entrance

**Rule: the last element before the footer on a preview home page, and nowhere else, is a block
addressed to the owner rather than to their customer. [I]** `docs/copy-funnel-spec.md` section 1 is
the canonical copy; the renderer does not paraphrase it. Held by `src/lib/render/html.test.ts`.

- **Home page only, preview only.** `previewBanner === true` and the page being rendered is `/`.
  An interior page of the same preview and any page of a published site render nothing. The rule
  guarding it lives beside the render call, not in the markup: the component itself does not know
  what page it is on.
- **It sits outside `.tail`.** The sticky call bar in 6.1 depends on being `.tail`'s last child, so
  the owner block renders as a sibling of `<main>`, between `</main>` and `<footer>`, and never
  touches that structure.
- **Presence, not the dashed "waiting" language.** The empty photo slot and the reviews empty
  state (section 6.2.1 and 7) are named gaps, drawn dashed, addressed to what is missing. This is
  an offer that is live now, so it is drawn solid: full-bleed `ink`, a bold accent cap along the
  top, a full-weight heading and a full-size button, the same weight the page gives its own closing
  `cta` band.
- **The theme's own tokens, not a fixed palette.** Background `ink`, heading and button surface
  `surface`, body text `inverse`, one accent-colored top edge. This is the exact "surface on ink"
  pair `.band.invert` and `.band.final` already use, which `themes.test.ts` already holds every
  theme to at 4.5:1 (`contrastRatio(c.surface, c.ink)` and `contrastRatio(c.inverse, c.ink)`), so
  the block is provably AA in all five themes without a new contrast pair to test. It inherits each
  theme's own radius and depth language on its button, which is why the button is a pill in
  `foundry` and a sharp rectangle in `heritage` in the same markup.
- **It bookends the preview notice.** Both chrome elements read on `ink` and both are CustomerReady
  speaking, not the business: the notice opens the envelope at the top of a cold link, the owner
  block closes it at the bottom.
- **The link is absolute, off the control host.** A preview renders on the tenant's own host
  (`<slug>.<TENANT_ROOT_DOMAIN>`), so a relative `/claim/<slug>` would 404 there. The button and the
  "something wrong" line both point at `https://<CONTROL_DOMAIN>/claim/<slug>`, `CONTROL_DOMAIN`
  read from the same env var `src/middleware.ts` uses, with the same fallback, so no caller needs to
  supply it. The slug itself is read back out of `siteUrl`'s subdomain rather than threaded as a new
  required argument, since every caller already builds `siteUrl` as `https://<slug>.<TENANT_ROOT>`.
- **"Something wrong above?" links to `/claim/<slug>#report`, not a `mailto:`.** A `mailto:` link
  hands the report to whichever mail client happens to be default on the reader's device, addressed
  to nobody in particular, logged nowhere. Routing it through the claim page keeps the report on a
  surface the product owns and can eventually log against the tenant, consistent with the project's
  own preference for recorded action over an unaccountable side channel (ADR-0004's spirit, though
  no consent grant is at stake here since nothing is being done on the owner's behalf yet).
- **`DISCLOSURE_GBP` is exported from `src/lib/render/html.ts`, defined once.** The claim, checkout
  and account surfaces the platform-engineer is building the same sprint show the same sentence;
  they import it from here rather than retype it, so there is one place it can drift from
  `docs/copy-funnel-spec.md` instead of several.
- **It is not a `Section`.** The model does not write it, it never reaches `runQaGate`'s word budget
  or reading grade, because those are computed from `SitePage.sections` alone (`budgetText` in
  `src/lib/pipeline/qa.ts`), and it has no path onto a publish render. This resolves the "needs a
  QA word-budget exclusion decision" note in the spec: no exclusion was needed, because the block
  was never inside the counted content to begin with. Pipeline-engineer still owns confirming that
  reading, and it matters more now than it did: the re-cut block is longer.
- **The re-cut, 2026-09-23 (spec section 1, primary gated lines).** It opens on ownership rather
  than on the preview ("This is yours the day you say yes."), carries the registrant line ("The
  domain goes in your name, not ours. The site and the writing are yours too, and every photo you
  send us stays yours.") which ADR-0013 unlocked and INV-29 S7 re-worded (compliance ruling
  2026-09-25: the retired "So does the site and everything on it." swept any stock photo on the
  page into the claim), and adds the no-call sentence. Measured on the rendered page before S7:
  79 words of block copy, 116 with `DISCLOSURE_GBP` and the "something wrong" line; S7 adds eight,
  **87 and 124**. The registrant paragraph is the one
  line drawn in `surface` rather than `inverse` and set a step up, because it is the only claim on
  the page a buyer can go verify himself at a registrar. Both colours are already in the pair
  `themes.test.ts` holds to 4.5:1, so this picks the stronger of two tested values, not a new one.
- **`EXPORT_SITE` runs alone here, and `EXPORT_PROFILE` never does.** INV-26 rule 3: the seven-day
  number without the site sentence beside it reads as the whole export policy, so where only one
  line fits it is always the site line. No time window is attached to it. Held by
  `src/lib/render/html.test.ts`, which also asserts the string "business days" appears nowhere in
  the block.

## 10. The product surface

Everything above this section is the tenant system: what a generated site for one of our
customers looks like. CustomerReady's own surfaces, the landing page at the control domain's root,
claim, checkout, account, and the CONFIRM wizard, are not a tenant site. Nobody picks a theme for
them, they are not rendered per business, and they carry CustomerReady's own name, not a customer's.
They still need one hand built, contrast tested palette rather than whatever ad hoc hex values
each page accumulated on its own, for the same reason a tenant theme does: an unreviewed color is
a risk, not a feature, and a product that tells customers to stop picking their own colors should
not be improvising its own.

This is not a sixth theme. It is not selected by anything, it does not vary per anything, and it
does not go through `src/lib/design/`. `src/app/control/_components/product-surface.ts` is a
single, always-on stylesheet the control layout (`src/app/control/layout.tsx`) injects once for
every route under `/control`, including the root the middleware rewrites `/` to on `CONTROL_DOMAIN`.

**Palette**, chosen sprint 2026-09-21-f, replacing the ad hoc greens and near-blacks the claim,
checkout and account pages had each been carrying independently since sprint 2026-09-21-e:

| Role | Hex | Role | Hex |
|---|---|---|---|
| `ink` | `#122019` | `accentInk` | `#FFFFFF` |
| `surface` | `#FBFAF5` | `inkMuted` | `#55625B` |
| `surfaceAlt` | `#F1EEE4` | `line` | `#DCE2D8` |
| `accent` | `#12684C` | `inverse` | `#CFE0D6` |
| `danger` | `#A3271F` | `dangerInk` | `#FFFFFF` |

Every pair the stylesheet actually draws was checked by hand against WCAG AA (4.5:1) before this
shipped: body `ink` on `surface` 16.1:1, `ink` on `surfaceAlt` 14.5:1, `inkMuted` on `surface`
6.1:1, `inkMuted` on `surfaceAlt` 5.5:1, `accentInk` on `accent` 6.75:1, `accent` on `surface`
6.5:1, `accent` on `surfaceAlt` 5.8:1, `surface` on `ink` 16.1:1, `inverse` on `ink` 12.3:1, white
on `danger` 7.3:1, `danger` on `surface` 7.0:1. `accent` on `ink` measures 2.5:1, below the 3:1 a
control edge needs (WCAG 1.4.11), so section 3's rule for tenant themes holds here too: **nothing
on an inverted (`.on-ink`) section is drawn in `accent`.** Marks go to `surface`, secondary text to
`inverse`, and a button on an inverted section (the landing page's closing call to action) is
`np-btn-on-ink`, page `surface` on `ink`, never the accent button.

`surface` and `surfaceAlt` sit at 1.11:1, inside the same 1.02 to 1.7 band rule 4.1 sets for a
tenant theme: a banded section is a join, not a second page, here as much as anywhere else.

**One palette, no `prefers-color-scheme` variant.** Every page this replaced carried its own
ad hoc dark-mode flip, a second, unreviewed palette nobody had contrast checked. A product's own
brand surface is allowed to be one fixed thing, the way a printed logo is; shipping a reviewed
light palette beats shipping two, one of them unreviewed.

**Type.** A fluid clamp scale distinct from the tenant system's (section 2's table is for
generated sites; this is CustomerReady's own), five sizes: `display` 34 to 56px for the landing
page's hero, `h1` 28 to 40px for a page's own heading (`Make {business} yours.`, `{Tier} plan`,
the business name on `/account`), `h2` 22 to 28px for a section heading, `h3` 18 to 20px for a
card heading, `lead` 17 to 19px for intro copy. Body text is a fixed 16px, small print 13px, and
an eyebrow label is 11px uppercase, tracked, in `accent`.

**Radius and depth.** One radius language, not a theme choice among four: 6px on inputs, 10px on
buttons, 16px on cards, because this is one surface, not five. Buttons carry a focus state
(`:focus-visible`, a 3px `accent` outline at 3px offset, recoloured to `surface` on an inverted or
TEST MODE section so it never lands accent on accent, non-negotiable 7) and a pressed state
(`translateY(1px)` on `:active`), the same two states the tenant system requires of a control.

**Two specificity rules that are load bearing, not housekeeping** (found by reading a screenshot,
sprint 2026-09-23-i, and both fixed in
`src/app/control/_components/product-surface.ts`):

1. `.np a{color:inherit}` is (0,1,1) and beat a bare `.np-btn-primary` at (0,1,0), so every button
   drawn as an anchor rather than a `<button>`, the landing hero's CTA and the anonymous ladder's
   three "Choose {Tier}" links, inherited body `ink` and rendered `#122019` on `#12684C`. That is
   2.3:1, an AA failure on the page's primary action, and it had shipped. The three button colour
   rules are now scoped `.np .np-btn-primary` and so on, (0,2,0), which wins on class count.
   A control that is a link and a control that is a button must render identically; if a future
   change makes them diverge again, this is the reason.
2. The palette tokens live on `:root`, not on `.np`, so `html` can read `--np-surface`, and
   `body{margin:0}` is set here because the root layout is not this file's to edit. Without both,
   a page shorter than the viewport (the checkout, a canceled account) drew browser white below
   the fold and an 8px pale frame around every full-bleed ink band.

**Where it is used.** The front-house landing page (`src/app/control/page.tsx`,
`docs/copy-funnel-spec.md` section 8) and the elevation pass on claim, the fake checkout, account,
and the CONFIRM wizard's two visible steps (sprint 2026-09-21-f). The Google Places suggestion
panel on CONFIRM's details step keeps its own neutral grey, deliberately outside this palette: it
is the visually distinct region INV-21 requires between what a visitor typed and what Google
suggested, and dressing it in CustomerReady's own colors would blur exactly the line that section
exists to draw. The Google Maps attribution mark beside it is untouched regardless, fixed by
Google's own Places attribution spec, not by either palette.

### 10.1 The front house, laid out to the re-cut funnel spec

Sprint 2026-09-23-i put `docs/copy-funnel-spec.md`'s re-cut (wedge order: ownership, no sales call
as integrity, no contract, preview as proof) onto the landing page and the funnel. The words are
growth's. What the design owes them:

- **The hero's second element is a designed panel, never a photograph and no longer a decorative
  glyph.** It is a three-row ledger, domain, site and content, Google profile, so the first screen
  shows the claim instead of decorating it. Section 7's rule that an image slot degrades into a
  designed panel applies to CustomerReady's own front house too, and here there is no photograph to
  wait for: a stock photo of a stranger's house would be worse than the ledger, on a page whose
  whole argument is that we do not do the things that burned this buyer.
- **The proof strip leads on one cell.** Cell one, ownership, spans the full width at every width
  and is set at `h1` size; the other three sit in a row of three above 640 and stack below it. A
  four-across strip gives four equal claims, and the evidence does not rank them equally.
- **One container, one left edge.** How-it-works, the three questions, and the closing ask now use
  a 240px head column plus a body column inside the same 1120 container the hero and ladder use,
  rather than a 720px centred column that put three sections' left edges 120px inboard of
  everything else. Collapses to one column at 900.
- **The export pair renders as two paragraphs, never as one.** INV-26 says profile first, never
  merged. On the account page's canceled state the two sentences had been concatenated into the
  keeps sentence and drawn as a single paragraph, which reads as one policy and lets the seven-day
  number appear to govern the site export. They are now separate `<p>`s in their own panel, which
  is also how the claim page draws them.
- **The tier ladder's unhighlighted cards carry the badge, hidden,** so the three cards' names,
  prices and buttons line up across the row. A spacer of a hand-picked height drifts the moment
  the badge does; the badge itself cannot. Dropped at phone width, where the cards stack.
- **The `?sent=1` register renders in place of the form, inside `#get-started`.** It briefly sat at
  the top of the page instead, because `/api/interest` redirected to `/?sent=1` with no fragment
  and the visitor landed at the top of a long page with no sign that anything had happened. The
  route now sends `/?sent=1#get-started`, so the register belongs where the fragment lands. A
  confirmation the visitor has to go looking for is not a confirmation, and the fix for that is the
  redirect, not a second copy of the words.

Proof: `out/screenshots/control/`, seven surfaces at 390 and 1280, the landing page's first screen
at both, and the `?sent=1#get-started` landing view at both, `scrollWidth` exactly 390 and 1280 on
every one. The re-cut owner block is in `out/screenshots/vandenberg-roofing-foundry/` and
`out/screenshots/bare-listing-heritage/`, which is also the two-fixture rule: the block has to hold
on the four-fact listing, not only on the one with material.

### 10.2 The front house, v3 (sprint kk)

Brendan: the landing "still feels basic and doesn't compete with competitors." Durable, B12,
Broadly and Podium were rendered and read at 390 and 1280 (`out/kk-landing-v3/competitors/`). What
they share: a display face set large and heavy, a product visual beside or under the headline,
generous band spacing, and one confident price row. v3 takes the visual moves and adds no words:
every rendered sentence is still a pinned kk3 line (`src/app/control/page.test.ts`).

- **One display family, self-hosted.** Headlines, section titles, the proof figures, step numbers
  and prices are set in Archivo 800, the vendored ironwood file, served from `/_fonts` (INV-30)
  behind ironwood's metric-matched local fallbacks, and preloaded (React `preload`, sent as a
  `Link` header). Body copy stays on the system stack. Display 40 to 62px, section titles 30 to
  48px, bands 64 to 112px, all through `tokens.fluid`. Tracking stays near -0.02em: at -0.035em
  Archivo 800's word spaces closed up ("yourfinished"), seen in a screenshot and fixed. [I]
- **The hero art is a wireframe, not a product shot.** It shows a laptop and a phone running a
  foundry first screen: bars for headings, blocks for buttons, the dot-grid panel on a lift
  shadow, and the phone's call bar. It is drawn in empty elements and CSS in foundry's palette,
  read from `THEMES`, and it carries no words, no name, no number and no image file. The whole
  thing is `aria-hidden`. Foundry was chosen over ironwood because an orange button inside the
  art would compete with the page's own green call to action. The ownership panel (12.1) sits
  over the art's lower left corner. FX2 governs screenshots of samples. Whether it also reaches
  a text-free wireframe is compliance's call, so it is flagged for review, not assumed.
- **The theme showcase is a band of five cards painted from tokens.** Each card takes the theme's
  palette, heading face and weight, radius, border width and default motif edge and texture, and
  lays out that theme's own first screen: ironwood's bracket and numbered list, heritage's crest
  over an inverted centred hero, harbor's split and ruled sheet, dispatch's rail and framed
  notice, foundry's glow and lifted panel. The words are the five theme names. The "Aa"
  specimen is CSS generated content on an `aria-hidden` element. The band is
  `content-visibility:auto`, so the four specimen faces (Lora, Source Serif 4, Plex Condensed,
  Inter, about 212 KB) are not requested until the band is near the screen. Measured: none of
  the three Lighthouse runs requested them. [M]
- **Rhythm.** Surface hero, ink strip, surface, alternate showcase, surface, alternate pricing,
  ink refusals, surface questions, ink ask. No two neighbouring bands share a tone.
- **One icon language.** A 24px stroke glyph on a tinted rounded tile, in every section. On ink
  the tile is `inverse` at 10 percent, never `accent`.
- **Pricing.** The ladder is shared with `/claim` and `/account`, so v3 restyles it only under
  `#pricing`. The price is set in the display face, every tier gets the same treatment, and no
  badge or accent border appears while `mayRecommend` allows none (PS5).
- **Header and footer.** The header was already sticky. It now sits on a 94 percent surface with a
  backdrop blur, and falls back to opaque where blur is unsupported. There is still no button in
  it (12.2). The footer sets the name and the links on one row, with the two Google lines under a
  rule.
- **Motion.** Transform only, never opacity, and only under `prefers-reduced-motion:
  no-preference` (5.2.6). The hero's phone and panel settle 22px once on load, and the laptop's
  heading bars draw in. Below the fold, cards rise on a `view()` timeline under
  `@supports (animation-timeline:view())`.
- **The 0.115 CLS on `<main>` (qa-live run 1) was stylesheet order.** The chrome and landing
  `<style>` tags rendered after `</footer>`, at bytes 27565 and 29601 of a 91583-byte streamed
  document. A cold paint could lay out the header with the logo at its intrinsic 640px, then
  pull `<main>` up once the rules arrived. The styles now come before `<SiteHeader />`. Measured
  after: CLS 0.000 on all three runs. [M]
- **Inline CSS ships twice** in an App Router page, once in the HTML and once in the RSC payload.
  The landing and chrome sheets are minified at module load (`minifyCss`, comments out,
  whitespace collapsed), and the specimen faces declare their latin file only. Measured: the
  document went from 43.6 to 39.6 KB gzipped. [M]

Proof: `out/kk-landing-v3/` has before and after at 390 and 1280, fold and full, plus per-section
crops, and Lighthouse mobile x3 before and after.

**Section 13 (sprint kk4), same surface.** Five pinned bands. Who we build for comes after the strip:
five cards, each with its pack's own mark from the trade icon set. Listing and website comes after
what you get: two cards and the K3-N1 refusal. The designs band takes its heading, lead and
captions, and "27" is counted from the option sets. Checked comes after how it works, on ink, with
the turns-away panel beside it. Questions to ask anyone comes after the refusals, so a whole band
separates it from the ladder. The tones still alternate. "135 of 135" is computed from
`everyPresentation` and `checkPresentation`. The speed row and the "0" row print only from
`landing-proof.ts`, a record of one run on the shipping build, read under the B7/F1 rule and
checked by test against the run files. On 2026-09-29 heritage had a sub-97 run in two consecutive
sets, so the speed row is off and heritage's speed is reopened as a design problem. [M]

### 10.3 The landing design system (sprint ll1)

Built from `docs/design/landing-system.md`, which is the standard for every control page from
ll1 on: one token sheet in `product-surface.ts` (solid colours with every pair computed, nine type
roles, one 1200 container, four radii, two shadows, `--np-edge` on every control edge at 3:1 or
more), the chrome and the ladder on those tokens, and the landing rebuilt on the section patterns
with the signal motif. The theme showcase in 10.2 is gone (Brendan: stop revealing the templates),
and with it the landing's last read of `THEMES`; the hero is one phone wireframe in the product
palette. Where 10, 10.1 and 10.2 disagree with that document, that document wins. Measured on the
ll1 build, landing, Lighthouse mobile x3: performance 96, 100, 100; accessibility 100 x3. [M]

## 11. What is not in the system yet

- Real photography at volume, still the single largest remaining gap in how these sites look.
  Owner photos render (7.1), but `person` and `product` have no position, one job pair is the
  ceiling, there is no focal point, generation does not yet read approved photos, only the
  promote does, and the promote's map does not yet read the floors, so a second photo of a kind
  that would qualify waits behind a first that does not (7.2)
- A logo slot, for businesses that have one
- Review and testimonial components, which need the Google integration first
- Logo and photo derived accent selection. Extraction will pick the nearest member of the
  pre-tested accent set, never a rendered colour, and it waits on storage, on EXIF stripping, and
  on the INV-6 ruling in `docs/03-compliance.md`
- A four fact site at 1280 still has a services band that is a heading and one sentence, and a
  contact band that sets the number twice under a heading that is the number. The type plate and
  the grain answer the first screen; below it the answer is material, not layout

## 12. The stock atmosphere band

INV-29 lets one kind of stock photo onto a generated site, and only in positions this document
owns (ADR-0020 decisions 1, 2 and 5). Rule 6 in section 6 stands unchanged: an owner slot is never
a stock photo and never falls back to one. The band is a different object in a different place.

**Rule: a stock photo renders only as a full-bleed band between two sections, with no text on it,
from a fixed per-pack map, and only when both neighbours are safe. [I] for the design, bound 4 for
the neighbours.** Held by `src/lib/design/stock-positions.test.ts` and `src/lib/render/html.test.ts`.

- **Types.** `src/lib/photos/stock.ts`: `StockSlotKind = "atmosphere"` (`backdrop` named and
  deferred), `STOCK_SAFE_NEIGHBORS` (services, process, faq, cta), and the `source: "stock" |
  "owner"` discriminant, so a stock image does not type as an owner placement.
- **The map.** `src/lib/design/stock-positions.ts`, `STOCK_POSITIONS`. Every pack that has one gets
  exactly one position, on the home page, after `faq` and before `cta`: the one seam every pack's
  order ends on, late in the scroll, never in the first viewport. `showroom_retail` is empty by
  decision: its close is an invitation to a place ("Book a Showroom Visit"), and a photograph
  directly above an invitation to a place reads as that place. Each entry is justified in a comment
  against the neighbour rule.
- **The skip rule.** At render a position draws nothing when either neighbour is missing (sections
  are cut from the tail), is not a safe kind, or carries a claim. "Carries a claim" is deliberately
  wider than `Section.claims`: any typed proof payload, any item meta, any digit in the prose, or any
  town, person, licence or certification from the confirmed record. A false positive costs one
  photograph; a false negative puts a stranger's photo beside a claim about a real business. A
  skipped position leaves the page **byte for byte** what it was without stock (test-pinned), and a
  drawn band changes nothing else either: it is not a band for the alternation or the inverted-band
  count, and its CSS is emitted only on a page that draws one.
- **The crop.** Centre cover, `aspect-ratio` 12/5 (2.4:1) on a phone, 3:1 from 760, 4:1 from 1040,
  capped at 480px tall. Measured: 390x163 at 390 (2.40), 1280x320 at 1280 (4.00), in all five
  themes. `<picture>` with AVIF then WebP, 640/1280/1920 `srcset`, `sizes="100vw"`, width and height
  set, `loading="lazy"`, `decoding="async"`, never `fetchpriority`. Measured picks: the 1280 variant
  at 390@2x, the 1920 at 1280@2x.
- **No visible credit (retired 2026-09-26).** Until that date the band carried a credit line under
  the photo, "Photo by {photographerName} on Pexels", one link to the photo's Pexels page, `ink-muted`
  on `surface` with its own `checkPresentation` row, framed per theme signature. It was removed on
  Brendan's written instruction ("No credit is needed on the images; I'm not reselling them and it
  adds too much bloat to the website"), accepted by compliance as the INV-29 bound 6 amendment
  (`docs/03-compliance.md`, commit 96d56dc). The line was this office's choice, not a licence term:
  the Pexels Terms say no credit is needed, and the Guidelines only request one. What it stood beside
  still carries the duties: the photographer's name and Pexels URL written into every stock variant
  (S8), full provenance on the `media` and `stock_photos` rows, the provider link on back-house and
  CLI surfaces, and the export credits file (P2), now the only place the customer is told which
  photos are stock. The band is the photograph and nothing else: no `figcaption`, no link, no text,
  and `checkPresentation` dropped the credit row, since the band sets no colour pair. `heritage`
  keeps its double rules above and below the photo, which are a frame on the band, not text. S6 is
  retired; the rendered gate keeps its band, placement and row match checks. Do not put a visible
  credit back without a compliance ruling that asks for one.
- **The renderer picks nothing.** Placed images arrive as `RenderInput.stock` from the pipeline.
  The renderer refuses to draw any variant that is not a root-relative path on our origin, a credit
  record that does not link `www.pexels.com` (the record still feeds S8 and the export file, though
  nothing renders it), or an empty alt (`stockImageProblem`). The loud check for a
  third-party host is the QA gate's (S2).
- **Not proof.** Nothing from the band reaches the JSON-LD, the head or `og:image`, and the band
  carries no words, so it is outside the word budget and the reading grade by construction.
