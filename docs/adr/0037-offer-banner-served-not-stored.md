# ADR-0037: The offer banner is added at serve time, from an owner-typed row

- Status: **Proposed** 2026-10-27, pending Brendan on the PR (labels approval: migration, approval: visual).
  Migration 0037 is NOT APPLIED.
- Date: 2026-10-27
- Related: issue #67, #73 build order step 10, ADR-0003, ADR-0007, ADR-0017, INV-9, INV-13.

## Context
Growth promises "Seasonal offer or coupon banner". The owner types one short offer in /account,
sets an end date, and every page of the site shows it until that date, then it comes down with no
regenerate. Stored pages are written once and served many times; a banner baked into them would
outlive its end date.

## Decision
1. **One row per tenant in `site_offers` (0037).** Offer text (90 characters), an optional terms
   line (160), first and last day as calendar dates in the business's own zone (`ownerTimeZone`),
   both inclusive, at most 92 days apart. Saving replaces the row; "Take it down now" deletes it.
2. **Added per response, never stored.** `serveWithOfferBanner` runs on all three serve paths
   (preview, the owner's publish view, the published site). Each response reads the row, the plan
   and the record; any failed read serves the page unchanged. Tenant pages are `no-store` or
   `no-cache`, so the day after the end date the banner is gone on the next view.
3. **Growth and Command only, on an active or past-due plan.** Checked at save and at every serve,
   so a downgrade or a cancel takes the banner down.
4. **The same claims rules as page copy, checked at save and again at serve.** `checkOfferBanner`
   (src/lib/pipeline/offer-banner.ts) runs the page text rules and banned phrases, the rating rule
   and `unsupportedOffers` against the record, plus three banner rules: no "up to", no unstated
   condition (an asterisk, "restrictions apply"), and no financing words at all, since a banner has
   no room for the full Reg Z disclosure. The serve-time re-check means a fact withdrawn after the
   save takes the banner down with it.
5. **The offer amount is not held to the claim number rule.** "$50 off" is the owner's own price,
   typed by the owner, and the banner states its end date. This is the one place owner-typed text
   renders verbatim; it is first-party, not third-party data (ADR-0003 is unchanged).
6. **Theme tokens only.** The banner uses `--accent` and `--accent-ink`, the pair the call bar
   already carries at body size, so every presentation's tested contrast holds (ADR-0007).
7. **Refusals travel as fixed codes.** The account form redirects with reason codes
   (`OFFER_REASONS`); the page renders only fixed sentences, never text from the URL.

## Consequences
- The Foundation, Growth and Command cards keep "Seasonal offer or coupon banner" tagged
  `notBuilt`. Growth and Command are not for sale, a standing test holds every unsold item tagged,
  and #73 assigns that flip to #72.
- The banner sits outside the publish gate's rendered pass, so its checks live in
  `checkOfferBanner` and run at both ends.
- Each tenant page view adds one offer read; the plan and record are read only when an offer exists.
- Ruling 2026-11-12 (#67, #196, docs/03): decision 5 is narrowed. The amount takes only "$N",
  "from $N", "$N off" or "N% off"; every rule reads the text folded (NFKC, no zero-width
  characters or combining marks, look-alike letters as Latin) and disguised characters are
  refused; comparison, urgency and unbacked free wording are refused in every field; the owner attests on each save, and to the regular price behind any amount off. The
  Terms (section 5, "Offers you post") make the owner responsible for the offer being true, for any
  regular price an amount off is measured from, and for honoring it through its last day.
