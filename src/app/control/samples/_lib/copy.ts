/**
 * The gallery's words, `docs/copy-funnel-spec.md` 12.4, growth's draft, word
 * for word. PENDING COMPLIANCE (12.13 item 2): the route serves nothing until
 * `SAMPLES_GALLERY_APPROVED`, and it turns on only after the office reviews
 * the route with these words on it (SG9).
 *
 * The intro is not here. 12.4's "We built each site the way we build a real
 * one" is untrue as recorded (G3): every sample's words came from an agent
 * working session, not the production channel. The gallery renders V5-S1,
 * `SAMPLES_INTRO_V5` in `../../_components/landing-copy.ts`, approved
 * verbatim as the gallery intro, and true for the issue #43 samples:
 * the words were written for this gallery, and `buildSample` runs
 * `gateServedBytes` with no check skipped for `sample: true`.
 *
 * The card label is not here: SG4(c) puts the SG4(a) sentence on every card,
 * `SAMPLE_LABEL`, read from the schema module, never retyped.
 */
export const SAMPLES_HEADING = "Sample sites";

export const SAMPLE_CARD_LINK = "Look at this sample";

/**
 * Issue #82 (docs/03 SG7 amendment 2026-10-27, ADR-0037): the three served
 * samples carry stock hero photos, so the gallery says so, once, under the
 * intro. Plain words, and nothing that names a sample a customer or a
 * result (SG8). Pending compliance re-review of the #82 revision.
 */
export const SAMPLES_PHOTO_NOTE = "The photos are stock photos, not pictures of a real business or its work.";
