# ADR-0044: Business locations for Command multi-location, first slice

- Status: **Accepted**. Migration 0044 was applied to production on Nov 9, 2026
  (`supabase_migrations.schema_migrations` version 20261109193602, read back read-only on Dec 2, 2026);
  `business_locations` and `location_events` exist and hold 0 rows. Its DOWN steps stay documentation
  only. `LOCATIONS_LIVE` is still false. Correction note 2026-12-02: this line said "Proposed" and
  "NOT APPLIED" until today; the file header was read as the production state, and #373 and #374
  never queried `schema_migrations`.
- Date: 2026-11-09
- Related: issue #71; depends on #62 (Stripe add-on), #64 (per-location Google profiles), #11 and #12
  (numbers and the Twilio subaccount). ADR-0003, ADR-0011, ADR-0017, INV-9, INV-15.

## Context
Brendan decided on Oct 24, 2026 to build multi-location for Command: 3 locations included, at most 5
at launch, the 4th and 5th at $150 a month each, each adding 1 tracking number, 500 call minutes and
300 texts to the shared allowance. Until now one tenant had one set of facts in `business_facts`.

## Decision
1. **A new table, `business_locations`, beside `business_facts`, not a rewrite of it.** Each row is
   one place: name, address or service-area-only flag, phone, hours, towns, services, licenses if they
   differ, the owner's own profile id once connected, status (draft, confirmed, removed). An
   append-only `location_events` keeps who confirmed a location and who confirmed a removal.
   `business_facts` stays the record for everything that is the business, not the place.
2. **No rows means one implicit location read from `business_facts`.** 0044 backfills one confirmed
   location per tenant with facts, but the application never needs the backfill to render: a
   single-location tenant gets no location pages, no home list and no new schema, so every existing
   site renders as it does today. Location pages begin at two published locations.
3. **The cap of 5 and the one-way removal live in the database; the tier rule lives in code.** The
   tier is the subscription's, and a downgrade has to see the location count first
   (`canChangeTier`).
4. **"Nearest location" for a town page is read from confirmed facts, not geography.** We hold no
   coordinates. A location in that town first, then one whose service area lists it, by position.
   Revisit only if we start storing coordinates, which needs its own compliance review (no Google
   geocoding results may be cached, INV-6 and ADR-0011).
5. **Mid-period allowance follows Stripe's proration.** An extra location added partway through a
   period adds its minutes and texts in proportion to the part of the period it was on the plan,
   rounded down; removing one keeps the share it earned. Tracking numbers are whole: held while the
   location is on the plan, released when it is removed (`extraAllowanceForPeriod`).
6. **`gbp_connections` is not touched here.** Keying it per location changes a primary key on a
   Google-facing table, so it ships with #64 and the compliance officer's review.

## Consequences
- A future agent must not render location pages for a single location, or derive a location from any
  source other than a confirmed row or `business_facts` (ADR-0003, INV-9).
- The renderer, the serve route, the db adapter, `/account` and the Stripe quantity are not wired in
  this slice; the functions they will call are built and tested in `src/lib/locations/`.
