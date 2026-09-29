/**
 * The owner's confirm step (compliance item L10-kk2, docs/03, ruling
 * 2026-09-29, sprint kk3) and the checkout refusal that rides with it. A code
 * constant, not an env var, so turning it on is a reviewed commit with its
 * conditions in the diff, the way `src/app/control/_components/launch-flags.ts`
 * works. `as boolean` keeps both branches type-checked while it is false.
 *
 * While false: `/account` renders exactly as before (no confirm step, the plan
 * buttons as they were), the two confirm actions do nothing but redirect back,
 * and `chooseTierAction` does not consult the facts gate.
 *
 * Turned on only in a commit that:
 *   1. replaces every placeholder in `./fact-confirm-copy.ts` with text growth
 *      drafted and the compliance office approved, and sets
 *      `FACT_CONFIRM_COPY_STATUS` to "approved" (a test refuses the flag while
 *      the copy is a placeholder);
 *   2. follows the integrations-engineer's `Db.factAttestations` and
 *      `Db.factCorrections` (`src/app/_lib/sites/attestations.ts`), with 0021
 *      applied, if postgres mode is to do anything but refuse;
 *   3. meets docs/03 "Ruling 2026-09-29 (sprint kk6)", KK6-F1 to KK6-F5 (the
 *      operator's resolve command is `npm run facts:corrections`, since a
 *      report holds checkout until an operator resolves it).
 */
export const FACT_CONFIRM_STEP_ENABLED = false as boolean;
