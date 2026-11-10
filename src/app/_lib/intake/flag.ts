import type { DataBackend } from "@/app/_lib/data-backend";

/**
 * `/start`, the trade start form (ADR-0032). A code constant, like the flags
 * in `src/app/control/_components/launch-flags.ts`, so turning it on is a
 * reviewed commit. `as boolean` keeps both branches type-checked.
 *
 * On since 2026-11-10: Brendan confirmed the support inbox receives mail
 * (ADR-0036, follow-up note), the last of the conditions below.
 *
 * While false: /start answers 404 unless `DATA_BACKEND` is files (local dev
 * and screenshots), and the landing's hero button and "Choose" buttons keep
 * scrolling to the interest form. When true, they all go to /start
 * (`WAITLIST_HREF` below).
 *
 * Turn on only in a commit that (a) has migration 0028 applied, and (b)
 * records the compliance officer's review of the consent line and the words
 * beside the button (docs/03, ruling 2026-09-29 sprint kk, F1, R1 to R8) in
 * the journal. Issue #39 adds: (c) migration 0034 applied, so the daily
 * request purge can delete (ADR-0036), and (d) Brendan has confirmed that
 * the support inbox receives the new request alert.
 *
 * Turning it on also retires the home page waitlist (issue #39): the
 * landing's form band links to /start and `/api/interest` answers 410.
 */
export const START_FORM_LIVE = true as boolean;

/** Where a waitlist button points: /start with the flag on, the landing's interest form with it off. */
export function waitlistHref(live: boolean): "/start" | "#get-started" {
  return live ? "/start" : "#get-started";
}

/**
 * The one waitlist href. The landing's hero button and the Foundation card both
 * read it, so there is one waitlist, not two, and they cannot drift.
 */
export const WAITLIST_HREF = waitlistHref(START_FORM_LIVE);

export interface StartFormState {
  live: boolean;
  backend: DataBackend;
  /** The privacy page the consent line links to. No live page, no stored email (same rule as /api/interest). */
  privacyLive: boolean;
}

/** Whether /start serves for this process. Files mode serves without the flag; postgres needs the flag. */
export function startFormServes(state: StartFormState): boolean {
  if (!state.privacyLive) return false;
  if (state.backend === "files") return true;
  return state.live;
}
