import type { DataBackend } from "@/app/_lib/data-backend";

/**
 * `/start`, the trade start form (ADR-0031). A code constant, like the flags
 * in `src/app/control/_components/launch-flags.ts`, so turning it on is a
 * reviewed commit. `as boolean` keeps both branches type-checked.
 *
 * While false: /start answers 404 unless `DATA_BACKEND` is files (local dev
 * and screenshots), and the landing's "Choose" buttons keep scrolling to the
 * interest form. When true, the landing's buttons go to /start.
 *
 * Turn on only in a commit that (a) wires the postgres store
 * (`INTAKE_POSTGRES_WIRED` in `./store`, `flag.test.ts` enforces it), (b) has
 * migration 0028 applied, and (c) records the compliance officer's review of
 * the consent line and the one email (docs/03, ruling 2026-09-29 sprint kk,
 * F1, R1 to R8) in the journal.
 */
export const START_FORM_LIVE = false as boolean;

export interface StartFormState {
  live: boolean;
  backend: DataBackend;
  postgresWired: boolean;
  /** The privacy page the consent line links to. No live page, no stored email (same rule as /api/interest). */
  privacyLive: boolean;
}

/** Whether /start serves for this process. Files mode serves without the flag; postgres needs the flag and a store. */
export function startFormServes(state: StartFormState): boolean {
  if (!state.privacyLive) return false;
  if (state.backend === "files") return true;
  return state.live && state.postgresWired;
}
