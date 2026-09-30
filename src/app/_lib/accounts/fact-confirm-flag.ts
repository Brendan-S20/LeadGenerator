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
 *
 * ON since sprint kk25: Brendan approved the flip in writing (queen, sprint
 * kk25), after compliance recorded 1 to 3 met (kk22 copy approved and pinned;
 * 0021 applied live 2026-09-29 with both Db tables; F1 to F5, KK22-T1 and
 * PB1a met through ruling kk24b). KK23-F5a's count is taken with
 * `scripts/facts-confirm-audit.ts` and recorded in the flip's journal entry.
 * Every test of the off path overrides this constant; none relies on it.
 */
export const FACT_CONFIRM_STEP_ENABLED = true as boolean;
