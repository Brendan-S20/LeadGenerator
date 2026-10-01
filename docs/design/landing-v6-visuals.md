# Landing v6 visuals (sprint mm1)

**Status: proposal and static mock, 2026-10-01. Nothing built, no source file changed.** Owner:
designer. It sits on `docs/design/landing-system.md` (the built system: tokens, type, patterns, the
signal motif) and pairs with growth's `docs/copy-funnel-spec.md` section 15 (the section map and the
words). Where this document and section 15 disagree, section 6 below says so.

Brendan's brief: the marketing site "similar to https://designbox.co.uk/lead-generating-websites/ ... it
includes the visuals and information necessary." This document takes each visual device that page
uses and says how we build an equivalent inside our system and what it may show under our rules.

Labels follow `docs/06-conversion-standard.md`: **[M]** measured (the measurement is named), **[I]**
industry consensus, **[C]** credible correlation.

---

## 1. How the reference was looked at

Playwright with the pre-installed Chromium, public page, no login, no form touched, the cookie banner
hidden with injected CSS rather than answered. First-party requests retried through the proxy (a JS
bundle and two fonts failed on the first pass and left the page unstyled); tracker hosts blocked, since
they carry no visuals. Screens: `scratchpad/mm1-reference/` (390 and 1280: fold, `*-view.png` per
section in the viewport, one element capture per section, the scroll frames in `frames/`, and
`sheet-*.png` contact sheets).

What the page is, measured **[M]**:
- 16 sections, 19,600px tall at 1280 and 26,987px at 390 once its scripts run.
- 61 script elements. GSAP 3.15 with ScrollTrigger and SplitText drive pinned scroll scenes (the
  process cards stack and tilt as you scroll), two marquees (industries, integrations) and a slider
  (case studies).
- Requests to googletagmanager.com, google-analytics.com, googlesyndication.com, bat.bing.com and
  bat.bing.net, plus a consent banner over the first screen at both widths.
- Every product vignette carries an invented person and an invented outcome. "Dan, boiler service",
  "Leads this month 23", "New 5-star Google review", "+66.67% increase in qualified leads", and
  "5.0, 52 reviews on Google" in the hero.

What it does well, and what we take: **every claim has a picture beside it.** Text on one side, a small
piece of product UI on the other, alternating down the page. The pictures are cheap (mostly HTML and
CSS, not image files) and they make an abstract promise concrete. That is the device. The pictures'
contents (people, counts, ratings, notifications) are what we cannot use.

What we do not take: scroll pinning, marquees, sliders, and anything that needs a script. Our landing
ships no JavaScript (landing-system 3.9) and loads nothing from another host (INV-30 in spirit, the
control host CSP).

## 2. Rules every device obeys

These bind each device in section 3. A device that cannot meet one is redesigned or refused.

1. **No script.** Horizontal rows are CSS `scroll-snap`. Nothing advances on a timer, nothing pins.
2. **No third-party request.** Images are self-hosted WebP served from our origin, fonts from
   `/_fonts` only. The mock makes 0 off-host requests on all three pages **[M]**.
3. **CSP-safe.** No inline script, no `on*` attribute, no `javascript:` URL, no remote `url()`. Styles
   stay in the landing's sheet as today.
4. **Tokens only** (landing-system 3). Every colour, radius, shadow, size and space value is an
   `--np-*` token. Vignettes reuse the existing pairs; this document adds no colour pair. The
   browser-chrome address bar is `inverse` on `ink` (12.26:1), the caption `ink-muted` on `surface`
   (6.12:1), the form vignette's edges `edge` on `surface` (3.59:1).
5. **One webfont.** Archivo 800 for display, title, figure and `h2`; the system stack for the rest.
   Sample screenshots are raster images, so the tenant themes' faces never load on our page.
6. **Drawings are drawings.** A vignette that is not a real render is built from empty elements, CSS
   and the landing's 24px stroke glyphs. W1 still holds inside `.hero-art` (no `svg`, no `img`, no
   text node). Outside `.hero-art`, inline stroke glyphs are allowed, as on the landing today.
7. **A real render is a whole, labelled render.** A screenshot of a sample is taken with the SG4(a)
   bar in frame (SG4(d)). That rules out cropping a sample's form or its call bar for a vignette, so
   those two are drawn (section 3.3). A raster capture of a rendered site in any drawing makes it a
   product shot, and FX2 applies (kk5 W3).
8. **No person, no count, no notification.** No name, face, avatar, time, date, "just now", rating,
   star, badge, unread dot, toast, or number in a vignette, unless compliance pins a labelled example.
   None is proposed here. The only digits on the page are the measured figures, the price, and what is
   inside a captioned sample shot.
9. **Images earn their bytes.** `width` and `height` on every `img`, `srcset` sized to the box, one
   eager image per page with `fetchpriority="high"` (the hero shot), everything below the first screen
   `loading="lazy"`. Budget, flags on: 160 KB of total transfer at 390. Measured: 139 KiB **[M]**.
10. **Every flag-gated device has its flag-off state designed.** Nothing renders as an empty frame, a
    "Coming" column or a placeholder.

## 3. Device by device

| # | Designbox device | Ours | Band (15.2) | Gate | In the mock |
|---|---|---|---|---|---|
| 3.1 | Hero wall of eight tilted site mockups | One sample, laptop and phone, captioned (FX2) | 2 | `SAMPLES_GALLERY_APPROVED`; flag-off is the shipped wireframe | yes, and the strip alternate |
| 3.2 | Portfolio carousel with outcome badges | Sample row, scroll-snap cards, SG4(c) label on each | 4 | `SAMPLES_GALLERY_APPROVED` | yes |
| 3.3 | Attract, Convert, Respond vignettes | Alternating text and vignette rows: call bar, quote form, measured figures | 5 | form row under `LEADS_REACH_OWNER` | yes, both states |
| 3.4 | Industry photo marquee | Five pack cards, icon tile plus a text-free must-have fragment | 6 | now | no, specified |
| 3.5 | Process: pinned, tilting photo cards | The node line with a small drawing per step | 7 | now | no, specified |
| 3.6 | Feature cards with mini UI, dark carousel | Card grid, one text-free fragment per shipped item | 8 | now | no, specified |
| 3.7 | Customer journey: phone with notification stack | Vertical node line, five drawings, stops at the owner's inbox | 9 | `LEADS_REACH_OWNER` | yes |
| 3.8 | Before and after slider, case studies | Refused on the landing | 11 | none | no |
| 3.9 | Stat bands (Google rating, client counts) | The proof strip's four terms, plus the measured figures | 3, 5 | now | yes |
| 3.10 | FAQ | Kept as built: sticky head, native `details` | 17 | now | no |
| 3.11 | Final CTA with phone button | Kept as built: form on ink, rings, no phone | 18 | now | no |
| 3.12 | Partner badges, integration logos, team photos, "ask the AI" buttons, cookie banner | Refused, or the founder photo only (15.13) | various | n/a | no |

### 3.1 The hero product shot

**Device.** Designbox fills the right half of its hero with eight screenshots of client sites, tilted
in perspective on dark. It is the most persuasive thing on the page: proof that the work exists.

**Ours.** One sample, two frames, one caption, exactly FX2:
- A laptop frame: a browser chrome bar (`ink-raised`, three `ink-line` dots, an address pill in `ink`
  reading `customerready.app/samples/<slug>` with a lock glyph) over a 1280x800 capture of the
  sample's home page.
- A phone frame overlapping its lower right: an `ink` bezel around a 390x844 capture of the same page.
- Both captures carry the SG4(a) bar, because the bar is the first element of every sample page and
  the captures are first screens.
- `SAMPLE_LABEL` as a visible `figcaption` directly under the frame, led by the signal dot.
- The laptop image's alt is FX2's, with the sample's trade. The phone image is `aria-hidden`, alt
  empty.
- The signal rings sit behind the phone (landing-system 3.7: large use number one).

At 390 the laptop takes the full column and the phone overlaps its corner. Without that, the address
pill clips the slug. The first screen keeps the button and the price line **[M]**: the button ends at
487px and the price under it. The shot starts below them and is the mobile LCP element: 1.4 s
simulated **[M]**.

**Which sample.** `thornquay-auto-repair` (ironwood). Its dark first screen reads against our light
surface, and it is a trade the hero's eyebrow names. Any trade sample works. The choice is a constant,
not a rotation: a rotating hero is a variable LCP image and a moving target for the FX2 review.

**Flag off (today).** The shipped wireframe phone, unchanged (15.4). Under the flag the wireframe
moves to band 5 (3.3).

**May not show:** more than one sample (see 6.1); a rating, review, "live" or "launched" tag; a
cursor; any word of ours inside the frame; a crop that loses the SG4(a) bar.

### 3.2 The sample row

**Device.** Designbox's "Our latest lead generation websites": four large photo cards with an outcome
badge ("Cost per enquiry cut by two thirds") and service tags.

**Ours.** Band 4 on `surface-alt`. A head (`Sample sites`, V5-S1) and one horizontal row:
- Each card has a thumbnail in a small browser chrome (the 640px laptop capture, lazy), the trade as a
  `micro` eyebrow, the made-up name as `h3`, `SAMPLE_LABEL` as `small` text (SG4(c)), and K3-S2 as the
  card's link line. The whole card is one link to `/samples/<slug>`.
- `scroll-snap-type: x mandatory`. Columns are sized so the next card always peeks (3.25 visible at
  1280, 82 percent of the column at 390), which is the only "there is more" signal. No arrows and no
  dots, because both need a script to work.
- A `Sample sites` link to `/samples` under the row.

The row is one of the page's two card-grid bands' worth of visual weight. It is a row, not a grid, so
section 3.6's cap of two card grids (bands 6 and 8) holds.

**May not show:** an outcome, a town, a tag other than the trade, a count of samples, "customer",
"client", "launched", "live", "result" or "case study" (SG8).

### 3.3 The phone band: our Attract, Convert, Respond

**Device.** Three alternating rows, each a heading and paragraph beside a white card of fake UI: a
search result with stars (Attract), a filled quote form with "Thanks Dan" (Convert), and a lead
handling log with "Leads this month 23" (Respond).

**What we can say.** We do not promise to be found (`RANKINGS_NOTHING_MOVES`), so there is no
Attract row and no search-result vignette (no map, no Google colours, no rank). Convert is the call
bar and the quote form. Respond is what happens after a request is sent, which growth moved to band 9
(3.7), where it can be told truthfully and at the right length.

**Ours.** Band 5, the `vrow` pattern: text five columns, vignette seven, alternating sides, ruled
between rows. Stacked at 960 and down, text first. The vignette sits on a `stage` (`surface-alt`,
`radius-l`).
- **Row 1, call and text, now.** V6-C1 as the `micro` label (pending pin), then the three rows as a
  dotted list. Vignette: the lower part of the wireframe screen, faded in from the top by a mask, the
  call bar at the thumb with the Call pill (phone glyph) and a round Text pill (speech-bubble glyph).
  Under the samples flag this is the full wireframe that left the hero. Without it, it is the crop, as
  15.7 asks.
- **Row 2, the quote form, `LEADS_REACH_OWNER` only.** V6-C2 label, V5-P6. Vignette: the form drawn
  in our tokens, with ADR-0028's field set and the LF9 pinned labels ("Name", "Phone",
  "Email (optional)", "What do you need? (optional)") and button ("Send Request"). Every field is
  empty. `aria-hidden`. This is not a capture: a capture of a sample's form would lose the SG4(a) bar
  (rule 7). Growth's 15.7 asks for a text-free outline instead. Section 7, C3 asks compliance to pick.
- **Row 3, the measured figures, now.** A three-cell ledger under a rule: the speed figure with V5-P5,
  the "0" with `CHECKED_OFFHOST`, then `CHECKED_NOTE` and the run date. No gauge, no dial, no ring.

**Flag off.** Rows 1 and 3. The band never draws an empty form row.

### 3.4 Who we build for

**Device.** An auto-scrolling marquee of 15 stock-photo cards, one per industry.

**Ours.** Band 6 cards, one per `WHO_PACKS` row (five), each with the pack's trade icon tile (the icon
set the tenant renderer already uses, by lookup, not by a model) and one text-free fragment of the
must-have the row names, as 15.8 specifies: a week of day blocks, three empty price bars with a licence
rectangle, a receipt shape with two warranty rows, an hours grid with four blank brand tiles, and a
person card with a fee table. Layout 3 plus 2 at 1280, not five across (landing-system 3.3), and one
column at 390 with the tile beside the heading. Static: a marquee is motion with no stopping point and
fails WCAG 2.2.2 without a pause control, which needs a script.

**May not show:** a photo, a logo or mark, a star, a town, a digit, a dollar sign, a shield.

### 3.5 How it works

**Device.** Five process stages as photo cards (staff at desks) that pin and stack, tilted, as you
scroll.

**Ours.** The node line as built (landing-system 3.6), with one small text-free drawing under each
step's words, in the request path's `draw` tile (3.7): a page shape for "We build it first", a link
pill for "You look at the work", a field list with empty boxes for "You check the facts", a plan card outline
for "You pick a plan", a page with a pill for the last step. No photos of people at work: there is
no team (15.13 holds the founder photo as the only photograph). No pinning, no tilt.

### 3.6 What you get, with a drawing per card

**Device.** Dark cards in a carousel, each with a mini UI at its foot ("Tap to call" pill, chat
bubble "How can we help?", booking rows reading "Confirmed").

**Ours.** Band 8 stays the second card grid, on `surface-alt` with `raise`. Each card gains a 96px
fragment above its heading, drawn from the same parts as the vignettes: the page shape (website), the
call pill (phone on every page), the form outline (quote form, under its gate), the globe glyph
(domain), the ticked list (checked before you see it). A Coming item gets no drawing (15.13): a
picture of a feature reads as the feature.

**May not show:** words or digits inside a fragment, a chat bubble with content, a "Confirmed" or
"Booked" state, a calendar.

### 3.7 The request path: our "first click to booked job"

**Device.** A phone with a notification stack: "New enquiry, Dan", "Auto-reply sent to Dan", "Dan
booked, Tuesday 9am", "New 5-star Google review", "Job done. Next lead incoming."

**Ours.** Band 9, `LEADS_REACH_OWNER` only, growth's five steps (15.9). The structure is a vertical
node line, not five across: head four columns (sticky at 1280), the line eight columns, each step a
node, its words, and a drawing tile to the right (under the words at 390, 168px wide). The drawings:
the form outline; a page with a heading bar, a line and the phone pill; a closed envelope; three ruled
empty rows with a download glyph; a phone glyph beside an envelope glyph. All `aria-hidden`.

It stops at the owner's inbox and account, because that is where our part stops.

**The owner email and the count.** The brief named both as product UI. Neither is drawn with content:
- The `lead_received` email is not pinned (LF3), so its subject, layout and fields cannot be shown.
  Step 3 is a closed envelope: no unread dot, no subject line.
- The weekly count (V5-P8) has no approved example value. Step 4 is the request list, not a chart,
  and the landing's rising `count` glyph is redrawn as equal bars before P8 renders anywhere (15.9,
  15.15 item 3).

If the queen wants either drawn with content, it needs a pinned, labelled example from compliance
(section 7, C6).

### 3.8 Before and after

**Device.** A draggable before and after slider of a client's old and new site, beside two outcome
percentages.

**Ours: refused on the landing.** We have no customer and no measured outcome (K3-Q2). A sample has no
"before". Band 11 keeps what our check turns away as a ruled list, with no screenshot of a refused
site and no score (15.11). This is not the tenant before-and-after gallery from the known-gaps list:
that one is owner photos of the owner's own jobs (ADR-0019 pairs) on the owner's site, and it is still
the most requested thing in the trades.

### 3.9 Stat bands

**Device.** "5.0" stars and "52 reviews on Google" in the hero. "500+ projects, 200+ websites, 93
percent retention" in the why-us band.

**Ours.** The proof strip (ink, `band-s`) carries four terms a buyer can hold us to: the ownership
cell at `figure`, then no sales call, cancel anytime and the price at `h2`, ruled by `ink-line`, then
`DISCLOSURE_GBP` (a price is stated). The only measured numbers are band 5's row 3 and band 11's, each
with its date and its caveat.

### 3.10 and 3.11 FAQ and the final ask

The same as designbox's in shape and already built: a sticky head over a native `details` list, and
the final form on ink with the signal rings behind it. Designbox's final band has a "Call 01702..."
button beside its primary. We have no number, and a phone control on our page is refused outside the
illustration (ll1).

### 3.12 Refused outright

Partner and certification badges (we hold none, and someone else's mark is not ours to show); the
integrations logo marquee (no integrations, third-party marks); team photos (15.13: one founder photo
under a proposed flag, never a team); "See what AI has to say" buttons (outbound links to chatbots with
a prefilled question, and 13.6 uses the slot for the buyer's own contract); the consent banner (we set
nothing that needs one).

## 4. Turning sample renders into marketing images

A screenshot drifts from the thing it shows. The pipeline makes that impossible to miss.

1. **Render** each sample through `readySamples()` (`src/app/control/samples/_lib/build.ts`): the
   same bytes `/samples/<slug>` serves, after `gateSample`, `gateServedBytes` and
   `sampleDocumentProblems`. A refused sample produces no image.
2. **Serve** those bytes from a local origin that maps `/_fonts/<sha>.woff2` to the vendored files,
   so the capture uses the real faces and makes no outside request (the mock's capture made 0 **[M]**).
3. **Capture** the first screen at 1280x800 and at 390x844. Before writing, assert that `.sample-bar`
   is the body's first element and lies inside the frame (SG4(a), SG4(d)). The mock's capture checked
   this for all six samples: bar at 0 to 48px at 1280 and 0 to 69px at 390, first element every time
   **[M]**.
4. **Encode** WebP at quality 72 to 74: laptop at 1280 and 640, phone at 390 and 240. Measured sizes:
   laptop 1280 is 38 to 53 KB, laptop 640 is 15 to 16 KB, phone 390 is 29 to 35 KB, phone 240 is
   15 to 17 KB **[M]**.
5. **Pin** each image to what it shows: a manifest beside the images records the sample's facts
   digest and a hash of the rendered home page. A test re-renders and fails when either changes, so
   a renderer or fixture change cannot leave a stale shot on the landing.
6. **Ship** from `public/marketing/samples/`, static-imported as the hero product shot was in sprint
   dd (the control host's root-path rewrite).

Steps 1 to 5 are a script (`scripts/sample-shots.ts`, proposed) that runs by hand and in CI's check
mode. They never run on a request.

## 5. The mock

`scratchpad/mm1-mock/`, generated by `build-mock.mjs`. Every sentence is an imported constant, quoted
verbatim, or one of growth's section 15 lines marked pending. Nothing is new copy.
- `index.html`: flags on (`SAMPLES_GALLERY_APPROVED`, `LEADS_REACH_OWNER`, `LEAD_COUNT_LIVE`). Header,
  hero with the FX2 shot, proof strip, sample row, phone band with three rows, request path.
- `today.html`: flags as today. Wireframe hero, proof strip, phone band with two rows.
- `hero-strip-alt.html`: the brief's hero strip (three samples, one caption) for compliance to rule on.
- `render-samples.ts` and `capture-samples.mjs`: section 4, steps 1 to 4, run for real on all six
  samples. `img/` has the 24 WebP files (672 KB for all of them, of which the flags-on page loads
  139 KiB).
- `shoot.mjs`: fold, full and per-band captures into `shots/`, plus `shots/report.json`.
- `lighthouse/`: Lighthouse 13.5.0, mobile, three runs per page.

Measured on the mock **[M]**:
- `scrollWidth` exactly 390 and 1280 on all three pages.
- 0 off-host requests. Archivo 800 loaded (`document.fonts.check` true).
- `index.html`: performance 100, 100, 100; accessibility 100 x3; CLS 0; TBT 0; LCP 1.4 s (the
  hero laptop image).
- `today.html`: performance 100 x3; accessibility 100 x3; LCP 1.2 s (the h1).
- Best practices 96, from the mock server's missing `favicon.ico`. The control host serves one.

Seen in the screenshots and fixed:
- At 390 the hero button ran to x=394. The address pill's unbreakable text set the grid column's
  min-content, and the hero's `overflow:hidden` hid it from `scrollWidth`. Fixed with `min-width:0`
  on the hero's columns, and a 390 layout where the laptop takes the full column so the slug fits.
- The band 5 wireframe crop was offset downward and would have hidden the call bar it exists to show.
- A stray rule over band 5's first row (`:first-of-type` counted the head).
- The form vignette at 390 ran about 500px for one sentence. The vignette's fields are now shorter
  there.
- The request path at 390 ran about 1,650px. The drawing tiles are capped at 168px.
- At 1280 the step text stretched to the drawing's height, which opened gaps under the titles.
- The handset image was 390px wide in a 112px box (Lighthouse image delivery). It now has a 240px
  variant with `srcset` and `sizes`.

## 6. Where this departs from the brief and from section 15

1. **The hero shows one sample, not a strip.** I agree with growth (15.1, 1.5). FX2 rules one shot with
   one caption. A row of made-up businesses in the hero is the image a buyer reads as "their clients",
   which is the SG8 harm, and the caption cannot sit "directly under the frame" of three frames at
   once. The strip the brief asked for exists twice: as the sample row in band 4, where every card
   carries its own label, and as `hero-strip-alt.html` for the office to rule on. Visually the alternate
   is the stronger image, and at 1280 each of its phones shows its own SG4(a) bar readably. That is why it goes
   to compliance rather than in the bin.
2. **The quote form vignette carries the pinned labels**, as the brief asked ("our real quote form").
   Growth's 15.7 asks for a text-free outline. Both are built in a line of CSS. Compliance picks (C3).
3. **The sample row shows five, not six.** `tallypine-bookkeeping` is held out of the landing row while
   KK23-PB1b stands. The gallery page is the office's call (C7).

## 7. What compliance is asked to rule on

- **C1, FX2's "visible".** The SG4(a) bar is in frame in both images at both widths, but the frames
  scale a 1280 page to about 350 to 450px and a 390 page to about 100 to 160px, so the bar's text
  renders at about 4 to 6px. The caption under the frame carries the sentence at 14px. Does "visible
  in both images at each size" accept a bar that is present but too small to read, with the caption
  carrying the words?
- **C2, the hero strip.** `hero-strip-alt.html`: three samples, one caption, each phone with its own
  SG4(a) bar, readable at 1280. Allowed under FX2, or one sample only? The designer and growth recommend one.
- **C3, the form vignette.** The LF9 pinned labels and button text inside a drawing of our component,
  every field empty, `aria-hidden`, under `LEADS_REACH_OWNER` only. Or growth's text-free outline. The
  drawing is not a picture of anyone's site, but it carries words, which is W3's trigger.
- **C4, the Text pill's speech-bubble glyph** in band 5's call bar drawing (growth asks the same).
- **C5, the band 9 drawings** under W1 to W3, as the hero wireframe is (growth asks the same).
- **C6, the owner email and the weekly count.** Drawn without content here. Would the office pin a
  labelled example of either ("Example", no real name, no real number)? The designer does not
  recommend it: an example count is a number on a page that bars outcome numbers.
- **C7, five samples in the landing row** while the gallery serves six, pending KK23-PB1b.
- **C8, the pipeline's pin (section 4, step 5)** as the way a sample shot stays true to the sample.
  Is a manifest-plus-test enough, or does every regenerated shot come back for review, as FX2's first
  ruling did?

## 8. For other owners

- **Platform** (`public/**`, the capture script's home under `scripts/`): section 4. Images ship only
  with `SAMPLES_GALLERY_APPROVED`, so they can land first and stay unreferenced.
- **Designer** (the landing's visual layer, next build sprint): bands 2, 4, 5 and 9 as mocked, bands 6,
  7 and 8's fragments as specified in 3.4 to 3.6, the `count` glyph redraw, and docs/05 10.3 updated to
  point here.
- **Growth:** no new words come from this document. The band 5 `micro` labels and every band 9 line are
  growth's pending V6 items.
- **Queen:** section 6 is the challenge to the brief. One sample in the hero, the strip in band 4, and
  the alternate shown to compliance.
