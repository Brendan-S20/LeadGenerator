# ADR-0040: The owner's before and after gallery is arranged in /account and drawn at serve time

- Status: **Proposed** 2026-10-29, pending Brendan on the PR (labels approval: legal, approval: visual,
  approval: migration). Migration 0041 is NOT APPLIED.
- Date: 2026-10-29
- Related: issue #66, #58, ADR-0019, ADR-0037, INV-1, INV-9, INV-14 (U2, U7).

## Context
Growth promises "Before and after gallery from your real jobs". The renderer draws one owner pair,
which the operator's promote places from the approved photo map (ADR-0019 decision 7). The owner
had no way to choose which pairs show, caption them, order them or take one off.

## Decision
1. **Pairs live in `owner_gallery_pairs` (0041), one row per pair.** A pair names one approved
   owner photo sent for a pack before slot and one sent for an after slot, a one-line caption
   (120 characters, the confirmed `GalleryItem.caption` ceiling), a position, who set it and when.
   A photo sits in one pair at most; at most 12 pairs per tenant. The database holds the same rules
   (unique indexes and a guard trigger that also checks both photos are this tenant's owner uploads).
2. **The owner arranges it in /account**: pair, caption, move up or down, take off. Every rule is
   checked on the server: plan, pack, each photo approved, unrevoked grant, right half, the pair floor
   (`pairFloorProblem`), and the caption gate. Taking a pair off is allowed on any plan and deletes
   the row only; the photos stay approved and kept.
3. **Drawn per response, never stored**, as the offer banner (ADR-0037): `serveWithOwnerGallery`
   runs on the preview, the owner's publish view and the published site. It replaces the body of each
   gallery band with the owner's pairs and keeps the band's id, tone, heading and the confirmed jobs
   list, dropping a job card whose caption a pair already shows. A pair the operator's promote already
   placed stays first, as drawn, so the "your photos are up" email stays true (INV-2, B5), unless the
   owner paired either of its photos, which then show in the owner's pair. Every
   save-time rule is read again per pair at serve, so a pair taken off, a photo withdrawn, a grant
   revoked, a caption the record no longer supports, or a plan without the gallery is off the site on
   the next request. Any failed read serves the stored page unchanged.
4. **Growth and Command only, on an active or past-due plan, for a pack that asks for job pairs**
   (`trades_replacement` today). Foundation keeps today's one-pair block byte for byte.
5. **The caption is the owner's words and passes `checkGalleryCaption`**: the page text rules and
   banned phrases, no rating, the record's offer and capability table (INV-9), and four caption rules:
   no superlative, no price or percentage, no financing words, no contact details. It is also each
   half's alt text ("Before: ..." and "After: ..."), so nothing describes a photo the owner did not
   write (ADR-0019 decision 5).
6. **No new design decision** (ADR-0007): each pair is the gallery band's own `.pair` plate; the
   added rules are the grid, the photo fill and the caption in theme ink.
7. **The owner sees their own approved photos** at `/account/gallery-photo/<media id>`, session
   scoped, approved and live-grant only, the 640 WebP variant approval made. Nothing is generated.
8. **The real-owner gate is unchanged.** `REAL_OWNER_LINK_CONDITIONS` (U2, U7) stay false until #58
   proves a real transactional send and a watched reply-to inbox. No real owner has photos to pair
   until then, /account says the link is not switched on, and the pricing item reads Coming soon
   through `liveWhen: "photo_links"` (no longer `notBuilt`).

## Compliance review (compliance-officer, 2026-10-29): PASS WITH CONDITIONS
- **No action_log row or INV-2 notice for the owner's own acts** (add, caption, move, remove): the
  owner acts himself, signed in, on photos already approved under his own grant. Rows are owed only
  when our act changes what the gallery shows.
- **Showing the owner his own approved photos in /account is inside the consent**, on conditions met
  here: the route is session scoped and `no-store`, never linked from an email or share link, and it
  is exactly `resolveOwnerVariant`, the site's own `/_media` check, so a tightening reaches both.
- **Finding 2, fixed here:** the pair the operator's promote placed stays drawn (decision 3), so its
  photos-up email is not made false.
- **Findings 1 and 3, /account part fixed here:** a pair off the site because a photo was taken down
  or its caption lost record support is marked so in /account, with no broken image.
- **Finding 1, ledger part, a gate before any real owner:** a photo shown only through the gallery
  that is then withdrawn or loses its grant must write its `site_photos` row and the B5 removal email
  with the pair line, as a served photo does. Not built here. `REAL_OWNER_LINK_CONDITIONS` carries it
  as `g1GalleryTakedownLedger: false`, beside U2 and U7, so the real-owner mint stays refused until
  it lands, whatever #58 does.

## Consequences
- The served page and the stored version can now differ in the gallery band, as they already do for
  the offer banner; the stored version's `ownerPhotos` still records the operator-placed pair.
- Each tenant page view with a gallery band adds one gallery read; photo, grant, plan and record reads
  happen only when the tenant has pairs.
