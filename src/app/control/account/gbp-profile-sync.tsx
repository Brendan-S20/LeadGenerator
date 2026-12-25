import type { ReactElement } from "react";
import {
  PROFILE_SYNC_BUTTON,
  PROFILE_SYNC_HEADING,
  PROFILE_SYNC_LEAD,
  PROFILE_SYNC_MATCHES,
  PROFILE_SYNC_MOVED,
  type OwnerProfileSyncView,
} from "@/app/_lib/gbp/profile-panel";
import { PROFILE_CHANGE_UNCONFIRMED_LINE } from "@/app/_lib/gbp/unconfirmed-copy";

type Action = (formData: FormData) => Promise<void>;

const CSS = `
.gbp-sync .np-h2{margin:0 0 8px}
.gbp-sync dl{margin:0 0 14px}
.gbp-sync dt{font-weight:800;margin:10px 0 2px}
.gbp-sync dd{margin:0;word-break:break-word}
.gbp-sync button{min-height:44px}
.gbp-sync .gbp-msg{margin:0 0 14px;padding:10px 12px;border-radius:var(--np-radius-s);border:1px solid var(--np-danger)}
.gbp-sync .gbp-msg p{margin:0}
`;

/**
 * Issue #64, slice 64-A: the proposed profile changes and the one approve
 * button. Renders nothing while hidden, which is every state while
 * `GBP_ENABLED` is false. Only the five approved lines and the existing field
 * labels appear here.
 */
export function GbpProfileSyncSection({ view, approveAction }: { view: OwnerProfileSyncView | null; approveAction: Action }): ReactElement | null {
  if (view === null || view.kind === "hidden") return null;
  return (
    <section className="gbp-sync np-card" id="gbp-sync" aria-labelledby="gbp-sync-h">
      <style>{CSS}</style>
      <h2 className="np-h2" id="gbp-sync-h">
        {PROFILE_SYNC_HEADING}
      </h2>
      {view.kind === "matches" ? (
        <p className="np-body" role="status">
          {PROFILE_SYNC_MATCHES}
        </p>
      ) : (
        <>
          {view.unconfirmed ? (
            <div className="gbp-msg" role="status">
              <p>{PROFILE_CHANGE_UNCONFIRMED_LINE}</p>
            </div>
          ) : null}
          {view.moved && !view.checking ? (
            <div className="gbp-msg" role="alert">
              <p>{PROFILE_SYNC_MOVED}</p>
            </div>
          ) : null}
          {view.checking ? null : <p className="np-body">{PROFILE_SYNC_LEAD}</p>}
          <dl>
            {view.changes.map((c) => (
              <div key={c.field}>
                <dt>{c.label}</dt>
                <dd>{c.after}</dd>
              </div>
            ))}
          </dl>
          {view.checking ? null : (
            <form action={approveAction}>
              <input type="hidden" name="planId" value={view.planId} />
              <input type="hidden" name="connectionId" value={view.connectionId} />
              <button type="submit" className="np-btn np-btn-primary">
                {PROFILE_SYNC_BUTTON}
              </button>
            </form>
          )}
        </>
      )}
    </section>
  );
}
