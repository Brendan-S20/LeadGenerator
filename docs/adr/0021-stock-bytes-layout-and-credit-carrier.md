# ADR-0021: Stock bytes live under the library id as width.format files, carry their credit in XMP, and are never overwritten

- Status: accepted 2026-09-27 (architect, sprint 2026-09-27-gg). Proposed by the integrations-engineer,
  sprint 2026-09-25-q wave 2b, to record choices the built store makes that a later agent could
  reverse by accident. Accepted because it is built and serving: both private buckets were created
  2026-09-25; 0011 to 0013 were applied and stock photos fetched, reviewed, placed and served on a
  live site 2026-09-26; the library filled across every pack with a position 2026-09-27, and the owner layout
  in the addendum shipped with ADR-0019 slice B (4a549f8). The consequence "Untested live" is closed
  by that. The orphan-variant consequence stands until the storage hygiene track lands; either way a
  sweep deletes only bytes that no approved or pending row references, and never rewrites any.
- Date: 2026-09-25
- Related: ADR-0005, ADR-0019 decision 3, ADR-0020 decisions 1, 3 and 5, INV-29 S8, migration 0011,
  `src/lib/providers/storage/`

## Context
ADR-0020 fixes the bucket (`stock-photos`, private), the master ceiling (2560 px), the variants
(640, 1280 and 1920 wide, AVIF and WebP) and the budget (the 1280 WebP at most 150 KB). It leaves
open four things the store had to decide: object names, where S8's credit goes, what happens when an
object already exists, and what counts as a refusal at the boundary. The pipeline already serves the
band from `/_media/<tenant media id>/<width>.<format>` (ADR-0020 decision 5), and 0011 fixes each
library row's `storage_path` as `stock-photos/<id>/source.<ext>`.

## Decision
1. **Layout.** `stock-photos/<library id>/source.<ext>` holds the sanitized master, never the bytes
   as received, despite the name (the path is 0011's and immutable). Variants sit beside it as
   `<width>.<format>`: `640.avif` to `1920.webp`. The file name equals the last segment of the
   served URL, so a serving route reads the tenant `media` row for the id and calls
   `stockVariantPath(row.storagePath, width, format)` (`storage/paths.ts`, no runtime dependency).
   Nothing is added to the row.
2. **Sanitizer.** Every rendition is encoded from raw 8-bit sRGB pixels after orientation and the
   2560 px fit, never from the file, so no container byte, metadata block or trailing payload
   survives. Refused before anything is written: a credit missing a name or an https page URL, a
   path outside `stock-photos/<uuid>/source.<ext>`, magic bytes that are not JPEG, PNG or WebP or
   disagree with the declared type, animation, any decoder warning, more than 40 MP (ADR-0019's
   ceiling, so some very large Pexels originals are refused rather than read), a width under 1920
   once oriented (a 1920 variant would be an upscale), and a 1280 WebP still over 150,000 bytes at
   quality 54 after the ladder 78, 70, 62, 54.
3. **S8 carrier.** One XMP packet per rendition, built from our record: `dc:creator` (the
   photographer), `dc:source` and `xmpRights:WebStatement` (the Pexels page). Not EXIF: EXIF's
   Artist is an ASCII field and a probe showed a UTF-8 name mangled in it, while XMP is UTF-8 and is
   where IPTC Core puts Creator. `readStockMetadata` reads the packet back from the bytes; the S8
   test and any audit use it.
4. **Never overwrite.** Uploads send `x-upsert: false`. "Already exists" is settled by reading the
   object back: identical bytes are a repeat of this put and pass, anything else is `conflict`. The
   encode is deterministic for a given input and codec build, which the repeat-put tests prove. So a
   retried request is safe, and reviewed bytes under an approved row cannot be replaced.
5. **No keyless fallback in a selector.** There is no `fromEnv` that returns the in-memory fake: a
   persisting caller given it would record rows whose bytes die with the process. Tests construct
   the fake; the CLI constructs the live store.

## Consequences
- The 40 MP ceiling and the 150 KB budget will refuse some Pexels photos. `stock fetch` reports each
  as a failure kind, and the operator fetches another page. Raising either is an ADR-0019 or
  ADR-0020 change, not a store change.
- Changing a variant name breaks every served band URL at once. The pipeline's `/_media` file names
  and `storage/paths.ts` must move together.
- A partly failed put can leave variants without a master under an id that has no row. Nothing
  reads them, and deleting them waits on the recorded rejected-bytes follow-up.
- Untested live: the bucket does not exist yet. The Storage request shapes are proven against a
  scripted `fetch` only.

## Addendum, 2026-09-25: owner photo layout (ADR-0019 slice B, commit 4a549f8)
1. **Same discipline, own bucket.** `owner-photos/<tenant id>/<media id>/master.jpg`, variants
   beside it as `<W>.<fmt>` (`src/lib/providers/storage/paths.ts`), read with the tenant id and
   refused under any other; never overwritten, as decision 4; `remove` deletes the seven exact keys.
   One difference: owner variants are never wider than the master (`ownerVariantWidths`), so a set
   may lack 1920. The 640 always exists, because the upload floor is a 720 px short edge.
2. **Variants are written at approval, never at upload.** Upload stores the master only.
   `approvePhotos` (`src/app/_lib/photos/review.ts`) calls `writeVariants` from the stored master
   before recording the approval; a photo whose variants cannot be made is not approved, and a
   re-run remakes them (identical bytes pass). A rejected photo never had variants.
3. **No XMP credit on owner photos, by design.** Decision 3's XMP is stock provenance (INV-29 S8):
   a third party's work carries its photographer. An owner photo is the owner's own, so nothing is
   written into it; anything written could only be invented or copied from the upload (GPS, a
   serial, a name), which the re-encode exists to strip. `owner-reencode.ts` says so above its
   encoders. Adding a credit block "to match stock" is a defect.
4. **The render map is keyed by `SlotKind`, so one before and after pair per site, an accepted v1
   limit.** `OwnerPhotoMap` (`src/lib/photos/owner.ts`) holds one photo per kind; of trades_replacement's
   three job pairs, one renders (the served pair keeps its place, else the first complete pair in pack
   order, `buildOwnerMap` in `src/app/_lib/photos/promote.ts`). Positions are fixed data in
   `src/lib/design/owner-positions.ts`. Slot-id keys are the recorded future shape; the change moves
   the map type, the builder, the position map and the promote's owner image rule together.
5. **Not built:** DRESS reading approved owner photos at generation (ADR-0019 decision 6). Generation
   stores an empty owner map, so a photo approved before any site is served goes up only when
   approve is re-run after serving, which remakes variants and runs the promote. Recorded follow-up.

## Addendum, 2026-09-27 (sprint gg): stock bytes hygiene (0854047 store, 4be6d92 reject wiring)
Supersedes the third consequence above ("deleting them waits").
1. **Reject deletes bytes.** `rejectStockPhotos` (`src/app/_lib/media/stock-store.ts`), after the
   status write, calls `removeRejected`, which re-reads the library row itself and deletes the master
   and its six variants by exact key; any status but `rejected` is `refused`, no row is `not_found`.
   The row is never deleted, so INV-29's provenance record stays.
2. **A failed delete never undoes the reject.** It lands in ops_audit as `bytes: "kept"` with the
   error kind; rejecting the row again retries only the delete (`stock.reject_bytes`).
3. **The sweep exists, nothing schedules it.** `sweepOrphanVariants` takes a directory only when its
   name is a uuid, every entry is a variant file (no master, no folder, nothing else), every entry
   is older than one hour, and no library row in any status has that id. Scheduling it is the
   queen's call; until then orphans cost storage only, never correctness.
4. **Guards that must not be loosened.** The delete capability is split: only `RejectDeps.bytes`
   carries `removeRejected`; approve and withdraw hold no delete. The store re-reads the row rather
   than trusting its caller. Paths come from the row, parsed and checked to sit under its own id;
   never a prefix delete, never a listing-derived delete outside the sweep. The one-hour floor
   (`STOCK_SWEEP_MIN_AGE_MS`) and the row-in-any-status skip stay. The fake runs the same guard
   code as the live store (`stock-hygiene.ts`). Each is a mutation-tested guard; weakening one is an
   ADR change.
5. **Pending, GG-H1 (before the first stock render).** "Never deletes served bytes" rests on a tenant
   `media` row naming its own approved library row's path, which today only the insert keeps. One
   additive CHECK on `media` binds them: `license <> 'pexels' or storage_path like 'stock-photos/' ||
   stock_photo_id::text || '/%'`, with a scratch test (docs/03, INV-28 status 2026-09-27).
