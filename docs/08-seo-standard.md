# CustomerReady: the SEO standard

**Evidence graded. Verified 2026-09-20. Labels as in `docs/06-conversion-standard.md`, plus
[G] for Google's own documented statement.**

The goal is a system that ranks reliably across hundreds of tenants and survives core and spam
updates. That goal is mostly served by refusing to do things, because the things that get a site
generator killed are the things every local SEO agency sells.

---

## 1. The structural truth: the website cannot win the local pack

**[G]** Google states local results are based on relevance, distance and prominence, and that there
is no way to request or pay for better local ranking. That is the entire official statement.

**[C]** Whitespark 2026, 47 practitioners scoring 187 factors, published November 2025. For the
local pack: Google Business Profile signals 32 percent, review signals 20 percent, **on-page
signals 15 percent**. The top pack factors are the primary GBP category, **proximity of the address
to the searcher**, keywords in the GBP business title, and **a physical address in the city of
search**.

**No amount of website work puts a Grosse Pointe roofer into the Sterling Heights map pack.** A
"Roofing in Sterling Heights" page can compete in localized organic results below the pack, and in
AI answers, and nowhere else.

**This is a sales-honesty rule, not just an engineering one.** Any CustomerReady copy implying that
city pages win map rankings is selling something that cannot be delivered. What the website does
drive is localized organic, where **on-page is 33 percent and the single highest rated factor is a
dedicated page for each service**.

Corollary: if we cannot also fix the customer's Google Business Profile, we are optimizing 15
percent of the pack equation and will own the blame for results we do not control. The profile work
is not an upsell, it is load bearing.

## 2. Architecture

In priority order, because this is also build order:

1. **A dedicated page per service.** The number one localized organic factor. **[C]** A roofer gets
   roof replacement, roof repair, gutters and siding pages before anything else.
2. **Internal linking with a real browsable hierarchy.** Number six for organic **[C]**, and it is
   also half the doorway defense. **[G]** Google's doorway examples include "substantially similar
   pages that are closer to search results than a clearly defined, browseable hierarchy."
3. **The GBP landing page.** Keywords in its title tag is the number four organic factor. **[C]**
4. **City pages, last, and gated.** Section 4.

## 3. On-page, and what is not worth doing

| Item | Verdict |
|---|---|
| Title and H1 carrying service plus city | Keyword presence supported **[C]**. No evidence for any specific template, pixel length or keyword position. |
| Distinct substantive content per page | The real requirement. |
| Word count targets | **No evidence.** Google says word count is not a ranking factor. Published "average word count of page one" charts are uncontrolled correlation. Our word budgets come from conversion data, not SEO. |
| NAP consistency across dozens of directories | **[I], the most over-repeated unsupported belief in local SEO.** Citations are 6 percent of pack weight and falling, and Google never mentions NAP consistency. Keep on-page NAP consistent because it is free and feeds AI extraction, not because it ranks. |
| Embedded Google Map iframe | **[I] with zero evidence, and a real Core Web Vitals cost.** Use a static image linking to Maps, or lazy-load below the fold. |
| `LocalBusiness` with the correct subtype, plus `BreadcrumbList` | **[G]** The only schema types with a documented search-feature payoff for a local service site. |
| `FAQPage` | **Dead. [G]** Restricted in 2023, fully dropped from Search in May 2026, tooling removed by August 2026. Shipping it produces nothing. |
| `HowTo` | **Dead. [G]** |
| `Service` schema | Valid markup, but it has never produced a rich result and is not in the gallery. Any claim that it does is false. |

## 4. City pages: the gate

**[G]** The live policy language, spam policies last updated 2026-08-28:

> **Scaled content abuse** is "when many pages are generated for the primary purpose of manipulating
> search rankings and not helping users... typically focused on creating large amounts of unoriginal
> content that provides little to no value to users, **no matter how it's created**."

> **Doorway abuse** is "when sites or pages are created to rank for specific, similar search
> queries," with the named example: "**having multiple domain names or pages targeted at specific
> regions or cities that funnel users to one page**."

A template with a city variable substituted in is, definitionally, both. The March 2024 update moved
enforcement from *how* content is made to *why and at what scale*, which is why "we used AI" is
neither a violation nor a defense. August 2026 spam update case studies concentrate on programmatic
page systems, including a site with 1.5 million URLs demoted domain-wide.

**`canPublishCityPage` in `src/lib/seo/` enforces four conditions. A city page does not publish
without all four:**

1. A real job done in that city, described.
2. A review or a photo from that city.
3. A service detail true of that city specifically: housing stock, permit process, drive time,
   seasonal pattern.
4. A link from site navigation. Sitemap-only pages read as doorways.

**Page count is bounded by territory actually served, not by the keyword list.** `cityPageCap` caps
at the confirmed service area and the tenant's tier cap from `TIER_PAGE_CAPS`. A single-crew
operator with sixty city pages is a doorway matrix no matter how well written each page is.

**What never ships:** "About {City}" encyclopedia boilerplate, which is scraped content with no
relevance to the service; fabricated local testimonials; spun synonym variants, which Google names
explicitly.

## 5. Platform risk, and the subdomain decision

This is the highest-leverage risk decision in the product.

**[G]** John Mueller, January 2026, on free subdomain hosting: it "attracts a lot of spam and
low-effort content... you're basically opening up shop on a site that's filled with, potentially,
problematic flatmates." Separately, scaled content abuse names "creating multiple sites with the
intent of hiding the scaled nature of the content."

Four hundred tenants each running a page matrix on `*.customerready.app` is tens of thousands of
template-derived pages under one registrable domain, with a shared HTML skeleton and shared phrasing
distribution. That is machine-detectable and the enforcement precedent is domain-wide.

**Therefore: a custom domain per customer is the default, not an upsell, and shared subdomains are a
preview-only state served `noindex` until a custom domain is connected.** This is already how the
middleware behaves. ADR-0002 and INV-10.

Site reputation abuse probably does not reach us as written, because we have no first-party
editorial ranking equity for a customer to exploit. That is a narrow escape, not safety. The real
exposure is scaled content abuse and doorway abuse.

**Vary template structure across customers.** Identical DOM and copy skeletons across hundreds of
domains is a scaled-content fingerprint even when the domains are unrelated. Four themes with
different structures is a start; it is not sufficient at 400 tenants, and the backlog carries a task
to measure our own footprint.

## 6. Core Web Vitals

**[G]** Current thresholds at the 75th percentile of field data: LCP 2.5 seconds, INP 200
milliseconds, CLS 0.1. INP replaced FID in March 2024. No change to the Core set has been announced
since; claims of a "2026 Core Web Vitals update" are not backed by any announcement.

**[G]** Google is unusually direct that this is a tiebreaker: "there is no single signal," and
Search "always seeks to show the most relevant content, even if the page experience is sub-par."

For our output: static HTML on a CDN passes LCP trivially. The failures are always images and fonts.
**INP is the metric a website product actually fails, and it fails it through third-party scripts**,
chat widgets, map iframes, review carousels and tracking pixels. We ship zero JavaScript by default
and any pixel a customer asks for is budgeted explicitly. Speed is defended on the conversion
evidence anyway, which is stronger than the ranking evidence.

## 7. AI search

**[G]** Google's own AI features documentation: "there are no additional technical requirements"
and "no special schema.org structured data that you need to add." This contradicts most of what the
paid GEO and AEO market sells.

**[X]** The one controlled study, Ahrefs May 2026, 1,885 pages that added JSON-LD against 4,000
matched controls: AI Overviews **minus 4.6 percent**, AI Mode plus 2.4 percent not significant,
ChatGPT plus 2.2 percent not significant. The widely sold correlation that AI-cited pages carry more
schema reflects site quality, not causation. **We ship LocalBusiness and BreadcrumbList for the
documented Google reasons and we never sell schema as an AI visibility feature.**

**[G]** llms.txt: Mueller, June 2026, "purely speculative... the file has existed for years, yet
none of the AI systems use it." We generate it because it costs nothing. We never charge for it.

What the evidence does support: **[C]** the business's own site is the most-cited source class
across every LLM tested, around 58 percent on ChatGPT. Google's AI Mode and Gemini lean on the
Business Profile. Foursquare reportedly powers 60 to 70 percent of ChatGPT local results, a pipeline
most local SEO never touches. And the intent split matters most: **AI Overviews appear on only about
15 percent of local-intent queries but 92 percent of informational ones, while local packs appear on
93 percent of local-intent queries.** **[C]**

**So the AI play is not the city page. It is informational content at the query tier where AI
Overviews actually appear**: what a roof costs in Michigan, whether Oakland County needs a permit,
when concrete pours stop for the season. That is a different content type and it is in the roadmap
as its own workstream.

## 8. Reviews as a ranking and conversion input

**[G]** Google confirms only that review count and positive ratings can help local ranking.
**[C]** Whitespark puts reviews at 20 percent of pack influence, with recency at number eleven and
sustained influx rather than bursts at number fourteen. Those are practitioner opinions, not
measured correlations, and no published regression of review signals against pack position exists.

**[C]** Consumer thresholds are much better evidenced and are what we should promise: 47 percent of
consumers will not use a business with fewer than 20 reviews, 68 percent require at least 4 stars,
74 percent prioritize reviews from the last three months, 80 percent prefer businesses that respond,
and **50 percent penalize generic templated replies.**

That last number is a direct constraint on our own product: **AI-drafted review replies must not read
as templates.** Genericness is the failure mode to engineer against, which is why replies are drafted
per review and never filled from a pattern.

## 9. What we will not tell a customer

That city pages will get them into another city's map pack. That NAP consistency across 50
directories will move their rankings. That an embedded map helps. That they need 1,000 words a page.
That FAQ schema gets rich results. That schema gets them into ChatGPT. That llms.txt does anything.
That Core Web Vitals are a major ranking factor. That AI Overviews have destroyed local traffic,
which no local-specific study establishes. That responding to reviews improves rankings; it improves
conversion, which is a better reason anyway.
