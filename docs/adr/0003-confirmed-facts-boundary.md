# ADR-0003: Confirmed facts are the licensing boundary

- Status: **superseded by ADR-0011** on 2026-09-21. The consequences paragraph here was right
  and the decision line was wrong on the Google Maps Platform terms; read ADR-0011.
- Date: 2026-09-20

## Context
Google Places terms permit storing the place ID indefinitely and essentially nothing else. Yelp
caps caching at 24 hours and forbids using its content to build a derivative business database.
A generated website is, by definition, persistent rendering of business data.

## Decision
Third-party data enters as `fact_candidates` with a source and an expiry, is shown to the
customer for confirmation, and only the confirmed record lands in `business_facts`. Rendering
reads exclusively from `business_facts`.

## Consequences
- Confirmed facts are customer-provided data we may persist and render indefinitely.
- The constraint produces better onboarding UX, so it costs nothing.
- Anything not yet confirmed must be re-fetched live on each render, with required attribution.
- The `places` adapter physically cannot persist beyond the place ID; enforced in the adapter,
  not left to caller discipline.
