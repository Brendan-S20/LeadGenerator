# Northlight: the design standard

**Version 0.1. 2026-09-20.**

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

A theme has exactly one accent. A second accent halves the value of the first.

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
page ends with `cta` or `contact`, and no two adjacent sections use the same background.

## 5. The themes

Four, chosen to cover the four target verticals. They differ structurally, not only by color.

| Theme | For | Character |
|---|---|---|
| `ironwood` | trades, roofing, concrete, auto, marine | Industrial. Sharp corners, heavy condensed headings, thick rules, high contrast, safety orange. |
| `harbor` | professional services, B2B, clinics | Calm. Serif headings, wide whitespace, hairline borders, deep navy on warm sand. |
| `foundry` | anything modern, the safe default | Clean. Geometric sans, soft cards, generous radius, deep green on near white. |
| `heritage` | long established family businesses | Traditional. Classic serif, double rules, small caps eyebrows, cream and oxblood. |

Adding a theme means: build the tokens, pass the contrast test, render both fixtures in it, and
look at the screenshots. Four good themes beat twelve unreviewed ones.

## 6. Non-negotiables

1. **Mobile first.** Every theme is designed at 390px and adapted upward. The owner and their
   customers read this on a phone.
2. **A phone call is the conversion.** The number appears in the header, in the hero, and in a bar
   fixed to the bottom of the screen on mobile. Tap targets are at least 44px.
3. **No JavaScript.** Nothing on a brochure site needs it, and the performance budget is easier to
   hold when the answer is zero.
4. **One webfont family per theme, `display=swap`, preconnected.** Two families is a second request
   and a second chance to shift layout.
5. **WCAG AA or it does not ship.** Enforced by test, not by review.
6. **Image slots degrade honestly.** Until real photography exists, a slot renders as a designed
   panel, never a stock photo of a stranger's house. The visitor is deciding whether these are real
   people who will show up.

## 7. What is not in the system yet

- Real photography, which is the single largest remaining gap in how these sites look
- A logo slot, for businesses that have one
- Review and testimonial components, which need the Google integration first
- A gallery or before and after component, which is the most requested thing in the trades
