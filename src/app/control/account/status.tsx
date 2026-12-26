import { ACCOUNT_STATE_COPY, CANCELED_BILL_LET_GO_LINE, CLAIMED_FACTS_LINES } from "@/app/_lib/accounts/copy";
import { activeStateLine, pastDueLine, type AfterLastRetry, type BillingRead } from "@/app/_lib/accounts/billing-lines";

/**
 * The account page's status card: the state line, and for a canceled plan
 * the site line and the export sentences (INV-26 ruling 2026-09-27, INV-28
 * ruling 2026-09-27 "The account page lines"). A pure render of an
 * `AccountStatusView`, so every branch is testable without a session, a
 * store or a request.
 */

/**
 * `unknown` is an active plan whose pause read failed (`pauseOf`): the card
 * shows no state line at all, because the active line and the paused line
 * each make a claim about money and a failed read cannot choose between them.
 */
export type AccountDisplayState = "none" | "claimed" | "active" | "paused" | "past_due" | "canceled" | "unknown";

export interface AccountStatusView {
  readonly state: AccountDisplayState;
  /** The state line, from `stateLine`, or null when none renders (unknown, no live flag on an active plan, a dropped past-due branch). */
  readonly line: string | null;
  /** Canceled only: the approved `site_line` for this tenant's site. */
  readonly canceledSiteLine: string | null;
  /** Canceled only: `EXPORT_PROFILE` when we hold manager access, else null. */
  readonly exportProfile: string | null;
  /** Canceled only: `EXPORT_SITE` or `EXPORT_SITE_NO_DOMAIN`, chosen from the domain record. */
  readonly exportSite: string | null;
}

/**
 * The confirm step's gate kind (`FactsGate["kind"]` in
 * `@/app/_lib/accounts/fact-confirm-gate`), restated here so this module
 * imports nothing of the step; a test holds the two lists equal both ways.
 */
export type ClaimedFactsState = "off" | "unavailable" | "held" | "needs_confirmation" | "confirmed";

/** What the state line reads from: the record's own live flag, and the page's provider read. */
export interface StateLineContext {
  /**
   * KK6-F2: the confirm step's gate kind, for the claimed line only. Absent or
   * `off` (the flag false) and `confirmed` keep "Pick a plan below when you're
   * ready."; the other three take their approved line (`CLAIMED_FACTS_LINES`).
   */
  readonly facts?: ClaimedFactsState;
  /** Canceled only: `lastBillLetGoOf`. Absent or false keeps the line that says an unpaid bill is still charged. */
  readonly billLetGo?: boolean;
  readonly live: boolean | null;
  readonly read: BillingRead | null;
  readonly now?: Date;
  /** Brendan's after-last-retry setting; defaults to the recorded constant. */
  readonly afterLastRetry?: AfterLastRetry;
  /** The business's own zone for the retry date (`ownerTimeZone`, ADR-0033). Eastern when absent. */
  readonly timeZone?: string;
}

/**
 * The state line, or null when none renders. `unknown` says nothing. Active
 * is keyed on the record's own live flag (docs/03 INV-28, sprint hh ruling):
 * live A, the test line, or nothing without a flag. Past due is 6.2's three
 * branches from the provider read, the same in both modes and never waiting
 * on the flag.
 */
export function stateLine(state: AccountDisplayState, ctx: StateLineContext): string | null {
  if (state === "none") return "Not claimed.";
  if (state === "unknown") return null;
  if (state === "active") return activeStateLine(ctx.live);
  if (state === "past_due") return pastDueLine(ctx.read, ctx.afterLastRetry, ctx.now, undefined, ctx.timeZone);
  if (state === "claimed") return claimedLine(ctx.facts);
  if (state === "canceled" && ctx.billLetGo === true) return CANCELED_BILL_LET_GO_LINE;
  return ACCOUNT_STATE_COPY[state];
}

/** The claimed line: the pick line only when a plan button can render (KK6-F2). */
function claimedLine(facts: ClaimedFactsState | undefined): string {
  if (facts === "needs_confirmation" || facts === "held" || facts === "unavailable") return CLAIMED_FACTS_LINES[facts];
  return ACCOUNT_STATE_COPY.claimed;
}

export function AccountStatusLine({ view }: { view: AccountStatusView }) {
  if (view.state === "unknown") return null;
  return (
    <>
      {view.line !== null ? (
        <p className="state-line" data-state={view.state}>
          <span className={`state-dot state-${view.state}`} aria-hidden="true" />
          {view.line}
        </p>
      ) : null}
      {view.state === "canceled" ? (
        <div className="canceled-keeps">
          {view.canceledSiteLine ? <p className="np-body">{view.canceledSiteLine}</p> : null}
          {/* Separate paragraphs, profile first when it renders at all, never
              merged (INV-26), set apart so the seven-day number visibly
              governs the profile line and nothing else. */}
          {view.exportSite ? (
            <div className="exit">
              {view.exportProfile ? <p className="np-disclosure">{view.exportProfile}</p> : null}
              <p className="np-disclosure">{view.exportSite}</p>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
