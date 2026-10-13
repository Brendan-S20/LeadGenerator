# Pricing page reference analysis (captured 2026-10-13, Playwright 1.63, 1280 and 390 wide)

Captured: housecallpro, jobber (needed a normal Chrome UA), durable, squarespace, linear, vercel.
Skipped: Thryv (403 / Cloudflare challenge with both default and normal UA), GoDaddy Websites + Marketing (403 Access Denied with both).

## Housecall Pro
- IA: no public price cards on /pricing. Hero with a 4-step plan wizard (industry, size, goals, results), then an "Included in every plan" icon grid, demo banner, feature carousel, proof stats with testimonials, FAQ.
- Toggle: none visible before the wizard. Most popular: none (prices gated behind wizard).
- CTA: orange "Start free trial" in hero, repeated in banner and proof band; small risk-reversal line under CTA ("14 days free. No credit card required. Cancel anytime").
- Coming soon: not shown.
- Visual: navy hero, orange CTA, blue links. Condensed uppercase display headline, 14px body. Inclusion grid uses small line icons in brand blue, 4 columns. Cards 12px radius, faint gray border, no heavy shadow.
- Takeaway: "Included in every plan" row and a one-line risk reversal under the CTA.

## Jobber
- IA: three plan cards (Grow, Connect, Core), then "Compare all Jobber features" button that expands a grouped comparison table, testimonial, add-ons, FAQ.
- Toggle: Monthly/Annual segmented control with "Save up to 25%" note; team size selector.
- Most popular: "Recommended" pill on Connect plus a darker 2px border.
- Card order: name, user count, one-line pitch, struck list price, big price /mo, billing note, full-width CTA, then "All Core features, plus:" with 6 checked items.
- Coming soon: not shown.
- Visual: price ~40px bold, plan name ~24px bold, items 13-14px. Lime green CTA, green check icons. Cards 8px radius, 1px gray border, no shadow. Generous 24px card padding.
- Takeaway: card anatomy (pitch, price, CTA above the list, "everything in X, plus") and the "compare all features" bridge.

## Durable
- IA: headline, Monthly/Yearly toggle, "All plans include" inline check row, three cards, "Compare all features" pill, trust row (Trustpilot stars, 3M businesses), full comparison table grouped (Website, Advanced SEO, AI credits, AI agents...), FAQ.
- Most popular: "MOST POPULAR" tab on top edge of the middle card, violet 2px border, violet filled CTA (others dark gray).
- Items: check + bold item title + one muted line of detail. List sits in a tinted inner panel.
- Table: sticky plan header row with prices, category header rows in gray, dash for not included, highlighted column tinted for the popular plan.
- Visual: light serif display heading, 13px items, soft 12px radius, very light shadow, lots of whitespace.
- Takeaway: highlighted column carried down into the comparison table; "All plans include" row.

## Squarespace
- IA: headline, "Pay annually / Pay monthly" toggle, four cards in a row, each with full feature lists grouped under small headings (Build your website, Accept payments, Sell products), then comparison and FAQ.
- Most popular: "Recommended" label on Core.
- Visual: black and white, uppercase small-caps CTA with arrow, thin rules, no shadows, big numerals. Grouped lists inside cards make cards long; at 390 cards stack and are very tall.
- Takeaway (negative): too many items per card; grouping belongs in the table.

## Linear (polish reference)
- IA: four cards in one row, each price + billing note + "All X features +" + short list + CTA; then logo row; then a dense comparison table grouped (Core, Triage, AI and agent workflows, Integrations, Team management, Security, Support) with a repeated CTA row at the bottom.
- Most popular: none, relies on order.
- Visual: dark theme, 13px table text, 1px hairline rows, plain check glyphs, quiet gray category labels, no shadows. Table at 390 scrolls horizontally with sticky first column.
- Takeaway: hairline table with category rows and a footer CTA row.

## Vercel (polish reference)
- IA: headline, three cards sharing one bordered container (no gaps), "Popular" gray pill next to Pro, middle card white on gray page. Tax note, then grouped table with section icon, title and one-line description per group.
- CTA: small pill buttons at the bottom of each card; primary filled black only on the recommended plan.
- Visual: Geist type, 32px prices, 13px items with small monochrome icons, 1px #eaeaea borders, 0 shadow, 6px radius.
- Takeaway: one primary CTA on the page, others secondary; group headers with one-line descriptions.

## Patterns adopted for CustomerReady
1. Three cards, recommended plan highlighted by a top badge and 2px brand border (Jobber, Durable). Foundation is the recommended and the only purchasable plan, so it is the highlight and holds the one filled CTA (Vercel).
2. Card anatomy: name, badge, price, one-line pitch, CTA, then 5 or 6 checked key items with "Everything in X, plus" (Jobber, Linear, Vercel). Full lists move to the table.
3. "Compare every feature" table grouped by category with hairline rows, dash for not included, Planned tags inline, highlighted column tint (Durable, Linear, Vercel). Horizontal scroll with sticky first column on mobile.
4. Trust row of plain facts under the cards (Housecall Pro, Durable) and a pricing FAQ.
5. No monthly/annual toggle: CustomerReady bills month to month only, so a toggle would invent an offer.
6. Coming soon plans get a muted outline badge and a disabled secondary button; Planned items get a small outlined tag. None of the refs show unreleased features; we keep them labeled rather than hidden because the lineup is the plan we are building toward.
