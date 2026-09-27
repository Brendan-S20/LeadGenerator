import { ACCOUNT_STATE_COPY } from "@/app/_lib/accounts/copy";

/**
 * The account page's status card: the state line, and for a canceled plan
 * the site line and the export sentences (INV-26 ruling 2026-09-27, INV-28
 * ruling 2026-09-27 "The account page lines"). A pure render of an
 * `AccountStatusView`, so every branch is testable without a session, a
 * store or a request.
 */

export type AccountDisplayState = "none" | "claimed" | "active" | "paused" | "past_due" | "canceled";

export interface AccountStatusView {
  readonly state: AccountDisplayState;
  /** Canceled only: the approved `site_line` for this tenant's site. */
  readonly canceledSiteLine: string | null;
  /** Canceled only: `EXPORT_PROFILE` when we hold manager access, else null. */
  readonly exportProfile: string | null;
  /** Canceled only: `EXPORT_SITE` or `EXPORT_SITE_NO_DOMAIN`, chosen from the domain record. */
  readonly exportSite: string | null;
}

export function stateLine(state: AccountDisplayState): string {
  if (state === "none") return "Not claimed.";
  return ACCOUNT_STATE_COPY[state];
}

export function AccountStatusLine({ view }: { view: AccountStatusView }) {
  return (
    <>
      <p className="state-line" data-state={view.state}>
        <span className={`state-dot state-${view.state}`} aria-hidden="true" />
        {stateLine(view.state)}
      </p>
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
