# Brief: redesign the CustomerReady pricing section (helm/pricing-redesign)

Brendan says the pricing section merged in #15 looks bad in UI, UX and information architecture. Redo it to match how competitor pricing pages look.

Read first:
- .helm/refs-redesign/analysis.md (competitor IA and visual analysis) and the screenshots beside it (housecallpro, jobber, durable, squarespace, linear, vercel at 1280 and 390).
- .helm/screenshots/redesign-before-{desktop,mobile}.png: the current section. Problems: three columns share one box with no separation, Foundation lists 13 items so the cards are uneven and long, the Coming soon plans look identical to the open plan, no comparison table, no pricing FAQ, the footer line is a run-on.
- src/app/control/_components/tier-ladder.tsx, src/app/_lib/billing/copy.ts (TIER_LINEUPS, mayRecommend, INV-28 notes), src/app/control/_components/landing.tsx (#pricing band), docs/03-compliance.md section 12.7, docs/05-design-system.md section 10.

Target IA for the #pricing band on the landing page:
1. Heading and the approved K3-P1 lead line (unchanged).
2. Three separate cards (gap between them, 12px radius, 1px border, soft shadow). Card anatomy, top to bottom: plan name + status badge, price with /mo, one-line pitch (the lineup promise), CTA, then "Everything in X, plus" lead-in where it applies and 5 or 6 key items with check icons. Planned items keep a visible "Planned" tag.
3. Foundation is the only plan open for sale. Make it the visual anchor: 2px accent border, accent badge stating availability as a fact (for example "Open now"), the only filled primary CTA. Growth and Command: muted "Coming soon" badge, disabled outline button reading "Coming soon". Do not use "Our recommendation" or any recommendation mark unless mayRecommend allows it (PS5 / INV-28); availability is a fact, a recommendation is not. Phones show Foundation first (it already is first).
4. A "Compare every feature" table below the cards built from data (add a grouped comparison structure in copy.ts derived from TIER_LINEUPS content, no new claims). Categories such as: Your site, Requests and leads, Reviews and reputation, Changes and support, Calls and texting, Billing. Rows show a check, a value (for example "5 service, 3 town"), a dash for not included, or a "Planned" tag. Column headers repeat plan name, price and status. Header row sticky on desktop if simple; on 390px the table scrolls horizontally inside its container with the first column sticky, or collapses to a per-plan list; it must not overflow the page.
5. Trust row of plain facts: Month to month, No setup fee, Your domain is yours, Cancel anytime. Keep DISCLOSURE_GBP and LADDER_FOOTER (or its approved meaning) visible.
6. A short pricing FAQ (3 to 5 items, details/summary like the existing #questions accordion) answering only what is true: what Coming soon means (the plan opens for sale when its items work), what Planned means, can I change plans later, is there a setup fee or contract, what happens to my domain if I cancel. Check existing approved FAQ copy in landing.tsx and docs/03 and reuse where it fits.

Keep /claim and /account working: TierLadder is also used there (onAction, anchorTo, neither). The comparison table and FAQ belong to the landing band only (a separate component is fine). Keep tierButtonLabel, the hidden tier field and server-side refusal of Growth and Command. Do not change billing logic, tiers.ts prices or availability.

Copy rules: CustomerReady is a work in progress; nothing reads as live beyond what is true. No em dashes, no AI filler, no "not just X", no rule-of-three padding. Plain words for tradespeople. Any new visible string must be added to the approved-copy list in docs/03-compliance.md section 12.7 (add a K3-P2... entry list) and covered by src/app/control/page.test.ts assertions. Update existing tests that pinned the old markup.

Visual: use the existing --np-* tokens and fonts. Type scale: plan name 18-20px 700, price 44-48px 800, pitch 15px, items 14px, table 14px, category rows 12px uppercase muted. 24-28px card padding, 16-24px gap. Check icons in accent; dash in muted ink.

Before finishing run: npm run typecheck, npm run style, npm run build, npx vitest run src/app. Fix failures. Do not commit, push or open a PR.
