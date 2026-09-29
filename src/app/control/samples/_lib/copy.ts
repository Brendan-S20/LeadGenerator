/**
 * The gallery's words, `docs/copy-funnel-spec.md` 12.4, growth's draft, word
 * for word. PENDING COMPLIANCE (12.13 item 2): the route serves nothing until
 * `SAMPLES_GALLERY_APPROVED`, and it turns on only after the office reviews
 * the route with these words on it (SG9). The intro's first sentence is true
 * only if every sample was recorded through the handoff channel behind the
 * same schemas and gate (12.4 claim 1); the second rests on `buildSample`
 * running `gateServedBytes`, which it does.
 *
 * The card label is not here: SG4(c) puts the SG4(a) sentence on every card,
 * `SAMPLE_LABEL`, read from the schema module, never retyped.
 */
export const SAMPLES_HEADING = "Sample sites";

export const SAMPLES_INTRO =
  "Every business below is made up. We built each site the way we build a real one, and each one passed the same checks. Tap one to look around.";

export const SAMPLE_CARD_LINK = "Look at this sample";
