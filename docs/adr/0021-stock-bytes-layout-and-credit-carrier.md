# ADR-0021: Stock bytes live under the library id as width.format files, carry their credit in XMP, and are never overwritten

- Status: proposed (integrations-engineer, sprint 2026-09-25-q wave 2b). Records choices the built
  store makes that a later agent could reverse by accident.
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
