# ADR-0053: The shop's product catalog (Shop 2 of 8)

Status: proposed, on the PR for issue #175. Migration 0056 is not applied.

## Context

Issue #175 (parent #173) asks for products with size and color variants, photos and optional stock,
edited by the owner in /account and by an operator in /ops, behind SHOP_ENABLED. Brendan's binding
decisions of 2026-11-10 hold: Standard connected accounts (ADR-0051), no sales cut, the store is an
add-on at $79 a month (pricing UI is #181), one Vercel app.

## Decision

1. **Five tables, tenant scoped in the schema.** `shop_categories`, `shop_products`,
   `shop_product_options`, `shop_product_variants`, `shop_product_photos` (0056). Every row names its
   tenant and every reference between them is a composite foreign key that includes `tenant_id`, so a
   row cannot point at another tenant's category, product or option even through the service role.
   RLS is on with `owns_tenant` and every client grant is revoked (the 0041 pattern).
2. **Options are values; a variant is a combination.** A product has size values and color values,
   each in the owner's order. One variant row per size by color combination (nulls not distinct),
   with an optional price override, stock count and SKU. A constant kind column on the variant's
   foreign key stops a color being used as a size. Saving with a new size keeps every existing
   variant's id, so #177's order lines can point at it.
3. **Stock is recorded, never lowered here.** A null count means not counted; 0 reads as sold out.
   Only the paid-order webhook in #177 lowers a count. No hold at checkout.
4. **Product photos are approved owner photos.** No new upload path: a product photo is a media row
   the owner sent through the photo link and the operator approved (ADR-0019), under a live grant,
   checked with the gallery's read (`GalleryPhotoTables`) and again by 0056's guard trigger. At most 8.
5. **Copy.** Owner-typed text saves as typed. A draft marked `copy_source = 'model'` must pass
   `checkModelProductCopy` (the banned phrases and the claims table, ADR-0003, INV-9) against the
   confirmed record, or nothing is written. Nothing writes model copy yet.
6. **Owner writes are server actions; operator writes are one named route.** /account/shop posts to
   a server action keyed by the session's slug. /ops/shop/catalog/act is a clause 5 allowlist
   addition (INV-28), gated by `requireWriteOperator()`, CSRF, and one `ops_audit` row per write.
   Both run the same dispatcher (`applyCatalogOp`).
7. **Wiring waits on 0056.** In postgres mode the catalog store is null until 0056 is applied
   (`catalog-wiring.ts`), the same posture as ADR-0051.

## Consequences

- A product save over PostgREST is several statements, each convergent; a save that fails part way
  leaves a product the owner can save again. #177 may move it to one RPC.
- A refused save returns to the editor with the stored values, not the typed ones.
- Reversing the composite keys or the photo guard would let one tenant's row name another's: do not.
