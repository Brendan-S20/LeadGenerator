# ADR-0016: DISCOVER finds pages by links, then sitemap, then probe, all inside one budget

- Status: proposed by the pipeline-engineer, sprint 2026-09-23-k, task 34. Wants compliance-officer
  review with the crawler diff before merge (rule 6).
- Date: 2026-09-23
- Related: INV-23, INV-21, INV-22, ADR-0015, `src/lib/pipeline/discover/targets.ts`,
  `src/lib/pipeline/discover/discover.ts`, `src/lib/pipeline/discover/cli.ts`

## Context

The sprint j pilot crawled 24 sites and wrote 3 records. Several sites served HTML but gave one
page, because discovery matched only exact paths like `/about` and `/contact` in body anchors. Two
of the three writes came from a single page. Brendan asked for broader discovery and a way to watch
a crawl locally. Breadth is the kind of change that quietly loosens politeness if it is done
carelessly, so the choices below are written down.

## Decision

1. **Three discovery sources, each gated on the one before leaving a gap.** Links on every fetched
   target page (nav structures and body, matched by path segment with case, hyphen, underscore,
   extension and trailing-slash variants folded, same registered domain, absolute or relative).
   The sitemap only when links did not name about, contact and services. Probes only when fewer
   than three pages were fetched after both. A well-linked site spends nothing on the sitemap or on
   probes, which the fixture tests pin.
2. **Sitemap requests spend the page cap.** A sitemap is a request to the business's server like any
   other, so it goes through the same fetcher, robots check, lane, interval and 12-request cap. At
   most two sitemap documents per crawl (a root, and one child of an index), XML content types only,
   512 KiB each, never a `.gz`, at most six pages taken. Missing, refused, oversized or malformed is
   silently nothing.
3. **Probes are a closed list:** `/about`, `/contact`, `/services` and their `.html` forms, skipped
   for a kind already fetched. Robots governs each; a 404 is a cheap no. Adding a path to the list
   is adding requests to every thin site, so it is a decision, not a tweak.
4. **Per-kind caps** (two each for about, contact, services, service area; one for hours) so a site
   with many location pages cannot spend the page cap on one kind. Service children stay bounded by
   the page cap alone, as in ADR-0015.
5. **The Maps-content scan runs per page, before any candidate is announced.** The event stream the
   CLI prints is an output channel, so it gets the same guard the result gets, and a hit stops the
   crawl before the next request. The end-of-crawl scan and the write-time scan remain.
6. **The CLI's logic lives in the module** (`cli.ts`, fixture-tested, no `console`), and
   `scripts/discover-run.ts` only binds it to the process. The typed URL is printed once and passed
   to `discover()`, which reduces it to scheme and host as before; nothing new is persisted.
7. **The F4 claim screen names directory badges too** (`angi`, `homeadvisor`, `super service`,
   `top pro`, `screened`) because "Angi Super Service" carries none of the twelve terms the
   compliance review listed. Tightening only; false refusals are accepted per ADR-0015 item 3.

## Consequences

- A thin site now costs up to nine requests where it cost two, about 18 s at the 2 s interval. The
  measured live smoke run against `example.com` was 9 requests in 16.5 s.
- `CrawlPage.discoveredVia` is optional, so candidate files written before sprint k still parse.
  Sitemap documents appear in `log.pages` tagged `sitemap_file`; a consumer counting fetched HTML
  pages should exclude them.
- The per-page `ms` includes the politeness wait before the request, as it did before this ADR.
