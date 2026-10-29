/**
 * INV-9, ruled 2026-10-29, Option 1 (Brendan via Helm, issue #112; ADR-0041):
 * paid-tenant fact edits, rebuild-first unpublished. One switch for the whole
 * flow, a code constant like `FACT_CONFIRM_STEP_ENABLED`, so turning it off is
 * a reviewed commit.
 *
 * While true:
 *   - `/ops/facts/act` edits facts on an `active`, `past_due` or `canceled`
 *     tenant (no `paid_tenant_held`);
 *   - the regenerate builds an UNPUBLISHED draft where KK6-F5 would refuse
 *     unconfirmed facts (`./regenerate.ts`);
 *   - the confirm step on `/account` checks the facts against a current draft
 *     when the served site was built from older facts, and a confirmation
 *     promotes that draft (`./fact-draft.ts`), with KK6-F5 checked again.
 *
 * While false the 2026-10-28 Option A hold is back: every paid edit is refused
 * before any write, and no draft is built.
 */
export const FACT_EDIT_DRAFTS_ENABLED = true as boolean;
