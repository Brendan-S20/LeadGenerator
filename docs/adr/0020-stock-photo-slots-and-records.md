# ADR-0020: Stock photos are one text-free kind, placed by a per-pack design map, drawn from a reviewed cross-tenant library, and recorded in checked columns

- Status: proposed
- Date: 2026-09-25
- Related: ADR-0005, ADR-0007, ADR-0010, ADR-0012, ADR-0019 (decisions 3, 5, 6, 7); INV-9, INV-12,
  INV-14, INV-15, INV-27, INV-28, INV-29; migrations 0001, 0002; `src/lib/photos/slots.ts`;
  `src/lib/providers/stock/`
- Why a new ADR and not an ADR-0019 addendum: ADR-0019 is proposed and in front of Brendan, and
  INV-29 binds these fields whatever becomes of it, so stock stands on its own record and reuses
  only ADR-0019's boundary, review verb and serving path.

## Context
INV-29 approves Pexels inside eight placement bounds and a field list. Four facts shape the design.
(1) Every `SlotKind` is an owner kind, and the union feeds `slotsFor`, `readiness`, the upload
allowlist and `localPhoto`. (2) INV-29 makes `reviewed_at` and `reviewed_by` NOT NULL on every
`pexels` row at insert, so a stock row is born reviewed and the review must live somewhere before
the tenant row exists. (3) The shipped adapter mints `license: 'stock'`, leaves the terms version
optional, and records neither `terms_read_on`, `terms_url` nor the fetched URL. (4) Bound 4 bars
stock beside a statistic, a town or a credential, and the hero carries the proof plate, so the hero
is out in any form.

## Decision
1. **One kind, `atmosphere`, in its own type.** A text-free full-bleed band between two sections.
   `StockSlotKind = "atmosphere"` lives in a new `src/lib/photos/stock.ts`, never in `SlotKind`.
   A placed image is a union on `source: "owner" | "stock"` and an owner position accepts only the
   owner arm, so bound 1 is a type error before it is a test (S5 adds a `@ts-expect-error` case and a
   disjointness test: no owner slot id begins `stock:`). Adding members to `SlotKind` was rejected:
   every consumer would have to filter, and S5 would rest on each remembering to. `backdrop` (text
   over a photo) is named and deferred: it needs per-theme contrast proof over an unknown image, and
   the sections that carry text are the ones that carry claims. `texture` is a subject class for the
   allowlist, not a position: fills are each theme's CSS signature (docs/05 5.2) and the only empty
   panels are owner slots (bound 1).
   **Floors:** source landscape, width at least 2400 px, width over height 1.3 to 2.0. Center cover
   crop to about 2.4:1 at 390 and 4:1 at 1280. Master at most 2560 px through ADR-0019 decision 3's
   re-encode, variants 640, 1280 and 1920 wide in AVIF and WebP with photographer and Pexels URL
   written in (S8), made once at library approval. Lazy, `decoding="async"`, width and height set,
   never eager or `fetchpriority`; the 1280 WebP at most 150 KB. This differs from ADR-0019's 1600 px
   hero because a full-bleed band is judged on width, and 2400 means the 1920 variant is never
   upscaled.
   **Count [I]:** at most one stock band per page, on at most two pages per site, never the same
   photo twice on a site, never before the third section (never in the first viewport, never the LCP
   element). A second band on a phone scroll reads as a mood board, the filler effect docs/09 cites.
2. **Placement is design data, never a model output.** `STOCK_POSITIONS: Record<PackId,
   StockPosition[]>` in a new `src/lib/design/stock-positions.ts`, designer-owned, with
   `StockPosition = { id, kind, page, after: SectionKind }`. An empty array is a valid value.
   Bound 4 as structure: `STOCK_SAFE_NEIGHBORS = services, process, faq, cta` is declared in
   `stock.ts`; a colocated test fails any map entry whose sections either side are outside it; at
   render a position is skipped when a neighbor is absent (cut from the tail) or carries any `Claim`.
   Widening that list is a compliance review. Subjects come from the industry-analyst's allowlist in
   `src/lib/industry/`; each entry needs an id, a query, orientation landscape, an alt template naming
   only what is in frame (bound 4), and its eligible kinds. Generation never searches.
3. **The cross-tenant cache is in, as a reviewed library.** Fact 2 forces a review record before the
   tenant row; reviewing once per photo and pack instead of once per preview is the difference
   between about two hours per pack set and about a minute on every prospect preview. Table
   `stock_photos`, service role only, no tenant (0007 revoke pattern): one row per provider, photo id
   and pack, INV-29's fields NOT NULL natively (review fields NOT NULL unless pending), plus pack,
   subject id, alt text, dimensions, content hash, status pending, approved, rejected or withdrawn.
   CHECK provider = 'pexels'. Bytes sit in private bucket `stock-photos` under the library row id,
   behind a storage interface that takes no tenant key and cannot reach `owner-photos`, nor the
   reverse. Operator flow, ADR-0019's pattern: `npm run stock -- fetch <pack> <subject>` searches
   and stores the top candidates as pending through the full re-encode boundary; read-only
   `/ops/stock` shows them from our origin with the prominent Pexels link (bound 6); `npm run stock --
   approve|reject|withdraw <ids>` is the named act, and approve attests bound 3 for every trade in
   the pack's examples. At generation, DRESS picks per position by rendezvous hash (ADR-0010's
   tenant seed, position id, library row id) over approved rows for the pack and kind, then mints the
   tenant `media` row copying the full record, review fields included, consent null. New approvals
   never touch a served site; a re-dress carries stock forward or removes it, never adds or swaps
   (bound 8). P3: `withdraw` lists tenants through the cross-tenant index, and each re-dress drops it.
   **Compliance confirms** that bound 7 is met by per-photo, per-pack approval copied onto each row.
   If it rules per tenant, approval gains a nullable tenant scope, additively, and nothing else moves.
4. **Columns, not jsonb.** P3 and the cross-tenant index want a real column, the dates want real
   types, and a column CHECK names the missing field in its error. Migration 0011 (platform-
   engineer), additive, raises unless zero `media` rows carry `owner_upload`, `pexels`, `unsplash` or
   `licensed_stock`. Adds to `media`: `stock_photo_id` (FK, restrict), `provider_photo_id`,
   `provider_page_url`, `photographer_name`, `photographer_url`, `license_name`, `terms_url`,
   `terms_version`, `source_url`, `source_sha256` (text), `terms_read_on` (date), `retrieved_at`
   (timestamptz), `review_status` (text, pending, approved, rejected, withdrawn), `reviewed_at`,
   `reviewed_by`, `consent_grant_id` (FK to `consent_grants`, restrict). Reuses `license 'pexels'`
   (0001), `slot` (0002), `storage_path`, `alt_text`. Adds no licence value: `stock` and `fake` never
   become one. Constraints:
   - `media_pexels_provenance`: `license <> 'pexels' or (` every text field above non-null with
     `length(btrim(x)) > 0`, `terms_read_on`, `retrieved_at`, `reviewed_at`, `stock_photo_id` non-null,
     `provider_page_url` and `photographer_url` like `'https://www.pexels.com/%'`, `source_url` like
     `'https://images.pexels.com/%'`, `terms_url = 'https://www.pexels.com/terms-of-service/'`,
     `license_name in ('Pexels License','CC0 1.0')`, `source_sha256 ~ '^[0-9a-f]{64}$'`,
     `review_status in ('approved','withdrawn')`, `storage_path ~ '^stock-photos/[0-9a-f-]{36}/'`,
     `consent_grant_id is null)`.
   - `media_owner_upload_has_grant`: `license <> 'owner_upload' or consent_grant_id is not null`.
   - `media_stock_slot`: `(license = 'pexels') = coalesce(slot like 'stock:%', false)`; stock rows
     carry `slot = 'stock:atmosphere'`, and no other row can take a `stock:` slot.
   - `media_stock_pexels_only`: `license not in ('unsplash','licensed_stock')`; reopening either is
     counsel plus compliance.
   - Index on `provider_photo_id` where pexels, across tenants; unique `(tenant_id,
     provider_photo_id)` where pexels.
   ADR-0019 slice A then adds only its own columns. The two URL hosts are confirmed against a live
   Pexels response before 0011 applies; a mismatch changes 0011 before it applies, never after.
   **Adapter (integrations-engineer):** persisted `license` is the provider; the Pexels profile pins
   `termsUrl`, `termsVersion` "Last updated: November 15th, 2024" and `termsReadOn` 2026-09-25,
   changed only on compliance's re-read; the record gains `sourceUrl` (the URL fetched); `sha256`
   is already the bytes as received. **Fake:** Postgres refuses it by construction, scratch included;
   the in-memory db may hold it under test only; keyless dev renders no stock.
5. **Credit path (S6).** DRESS writes into the stored page, immutable per version, a zod-typed
   `StockImageRef { source: 'stock', mediaId, positionId, width, height, alt, credit:
   { photographerName, pageUrl } }` copied from the tenant row (`src/lib/schemas/site.ts`). The
   renderer composes one template, "Photo by {photographerName} on Pexels", one anchor to `pageUrl`,
   as the band's figcaption, with no lookup. The QA gate checks each ref's credit anchor is on the
   same page, the ref matches its row, every source is same-origin (S2), and the credit is excluded
   from word budget and reading grade. Bytes serve from ADR-0019's reserved tenant-host path by tenant
   media id, never by library id.

## Consequences
- **Minutes.** About 45 seconds per approved photo; 25 per pack across six packs is about two hours
  once, a quarterly refresh about 30 minutes. Per tenant, zero: about 0.1 minutes per tenant-month at
  100 tenants in year one, 0.01 at 1000.
- **Cost.** The library is flat: about 150 photos at 2 MB with variants, 0.3 GB, cents a month.
  Transfer: a lazy band below the fold, about 120 KB when loaded, 0.12 GB at 1000 visits, about $0.02.
  Under $0.03 per tenant-month at 100 and at 1000. Operator-initiated searches stay far inside Pexels'
  free rate limits.
- **Reversible.** Each tenant row carries its full record, which is what makes the library droppable.
  The one-way door is a stock photo on a published site, which P1 gates.
- **Owners.** `src/lib/photos/stock.ts`, `schemas/site.ts` ref, DRESS pick, QA S2, S5, S6:
  pipeline-engineer. Position map and band: designer. Allowlist with alt templates: industry-analyst.
  Adapter fields, stock storage interface, db methods: integrations-engineer. 0011, the `stock` CLI,
  `/ops/stock`, the provenance-to-row mapping: platform-engineer, a task the wave 2 plan lacks.
