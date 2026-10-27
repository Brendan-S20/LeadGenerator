# ADR-0037: Stock photos on the three served samples, and the sample shots

**Status:** Accepted by Brendan in writing (issue #82, GO Oct 27 2026, Helm widget t564s2917, and the
scope comment of the same day). Compliance review under hive rule 6 is recorded in the journal.
**Date:** 2026-10-27

## Context

SG7 (docs/03, INV-10) says a sample is the product as bought today: owner photo slots render as they
do for a buyer with no photos, and stock renders only where INV-29 lets it render for a real tenant.
The gallery shipped that way in #61, and the gallery cards and landing shots stayed empty because
MM1-F2 held `SAMPLE_SHOTS` empty until a flip commit. Brendan asked for photos on the three served
samples and for the thumbnails, in issue #82, as an explicit exception for those three only, with no
fake reviews and no fake job proof.

## Decision

1. **Where photos go.** `src/app/control/samples/_lib/photos.ts` lists, per served sample, a Pexels
   photo for each page whose hero already carries an `imageSlot`. No slot id is added. Cobbanridge's
   gallery stays empty, cards and before and after pair: a photo over a card that names a job reads
   as that job, and a staged pair reads as a real job (compliance BLOCK 2026-10-27, INV-29 bound 4,
   INV-9). Photos carry no face in close up and no brand or product mark (INV-29 bound 3, SG3).
2. **How they render.** Heroes go through the renderer's own owner hero position, one map per page.
   Every alt begins "Stock photo:". Files are committed under
   `public/marketing/samples/<slug>/stock/`; the page loads them only from there, and
   `sampleDocumentProblems` refuses any other photo path.
3. **How the gate runs.** First, all of a sample's photo-free pages pass one `gateServedBytes` call
   together, exactly as before #82, so the cross-page checks see the whole site. Then each page with a
   photo is rendered again and gated again in full, on its own (each page has its own hero map, and
   the gate takes one map per call). On that per-page run the only findings let through are
   `INV-29 S5 stock-inside-section` and `INV-29 S5 stock-outside-band` on that page's own `<img>` or
   `<source>`, and only when the page's one stock reference is its own listed photo
   (`samplePhotoFindingAllowed`). So the cross-page checks run on the photo-free bytes, and the photo
   bytes, which differ from them only by the hero picture, pass every single-page check. The media
   ids keep "pexels" in them on purpose, so the gate sees the photos as stock. `gateServedBytes`
   itself is not changed; `build-gate.test.ts` pins the call shape.
4. **Real tenants and test samples are untouched.** Only `SAMPLE_FIXTURES` slugs have a set. A test
   fixture, a synthetic test entry and every real tenant render and gate exactly as before.
5. **MM1-F2 flips.** `SAMPLE_SHOTS` lists the three samples. `scripts/sample-shots.ts` captures them
   from the running server (refusing unless the served bytes equal `readySamples()`, the SG4(a) bar is
   first and in frame, and no request leaves the origin) and writes the C8 manifest; the drift test
   fails when a sample's facts or home page change.

## Consequences

- SG7's second and third bullets do not hold for the three served samples. Anyone reading SG7 alone
  will think the samples are photo-free; this ADR is the record that they are not, and why.
- Any change to a sample's home page fails `sample-shots.test.ts` until the shots are retaken.
- Swapping a photo is an edit to `photos.ts` plus the files, and a retake. Adding a photo to any other
  position, or to another sample, needs a new decision.
- Reversal: empty `SAMPLE_PHOTOS` and `SAMPLE_SHOTS`, delete `public/marketing/samples/`, and restore
  the MM1-F2 test.
