import type { ReactElement } from "react";
import { MANAGER_HEADING, MANAGER_SECOND_HEADING, MANAGER_UNAVAILABLE_LINE } from "@/app/_lib/gbp/manager-copy";
import type { OwnerControlsView } from "@/app/_lib/gbp/owner-controls";
import {
  CHANGES_DISMISS_BUTTON,
  CHANGES_HEADING,
  CHANGES_SAVED_LINE,
  PERMISSION_OFF_BUTTON,
  PERMISSION_OFF_LINE,
  PERMISSIONS_HEADING,
} from "@/app/_lib/gbp/owner-controls-copy";
import { isConnectClass } from "@/app/_lib/gbp/permission-off";
import type { PermissionOnView } from "@/app/_lib/gbp/permission-on";
import { BUTTON_SAVE } from "@/app/_lib/social/post-copy";
import { PROFILE_SYNC_BUTTON, PROFILE_SYNC_LEAD } from "@/app/_lib/gbp/profile-panel";

type Action = (formData: FormData) => Promise<void>;

const CSS = `
.gbp-ctl{margin:24px 0}
.gbp-ctl .np-h2{margin:0 0 8px}
.gbp-ctl .np-h3{margin:14px 0 4px}
.gbp-ctl ul{list-style:none;margin:0;padding:0}
.gbp-ctl li{margin:0 0 16px}
.gbp-ctl dl{margin:0 0 12px}
.gbp-ctl dt{font-weight:800;margin:10px 0 2px}
.gbp-ctl dd{margin:0;overflow-wrap:anywhere}
.gbp-ctl form{display:flex;flex-wrap:wrap;gap:10px;margin:0}
.gbp-ctl button{min-height:44px;padding:10px 18px;text-align:center}
.gbp-ctl-words{margin:0 0 10px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.gbp-ctl-msg{margin:0 0 14px;padding:10px 12px;border:1px solid var(--np-accent);border-radius:var(--np-radius-s)}
.gbp-ctl-msg[role=alert]{border-color:var(--np-danger)}
.gbp-ctl-agree{display:grid !important;grid-template-columns:auto 1fr;gap:10px;align-items:start;width:100%;margin:0;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:400}
.gbp-ctl-agree input{width:20px;height:20px;margin:2px 0 0}
`;

function Message({ line, error }: { line: string; error?: boolean }) {
  return (
    <p className="gbp-ctl-msg" role={error ? "alert" : "status"}>
      {line}
    </p>
  );
}

/**
 * Issue #64: the open change questions, with our values only, each answered by
 * approve or dismiss. `answer` is `?gbp_q=` from the address bar.
 */
export function GbpChangesSection({ view, answerAction, answer }: { view: OwnerControlsView | null; answerAction: Action; answer?: string }): ReactElement | null {
  if (view === null) return null;
  const failed = answer === "failed";
  // "Saved" is claimed only while profile changes are on, which is when an answer can be given.
  const saved = answer === "saved" && view.on.some((p) => p.permission === "profile_info");
  if (view.questions.length === 0 && !failed && !saved) return null;
  const several = view.questions.some((q) => q.location !== 1);
  return (
    <section className="gbp-ctl np-card" id="gbp-changes" aria-labelledby="gbp-changes-h">
      <style>{CSS}</style>
      <h2 className="np-h2" id="gbp-changes-h">
        {CHANGES_HEADING}
      </h2>
      {failed ? <Message line={MANAGER_UNAVAILABLE_LINE} error /> : saved ? <Message line={CHANGES_SAVED_LINE} /> : null}
      {view.questions.length > 0 ? (
        <>
          <p className="np-body">{PROFILE_SYNC_LEAD}</p>
          <ul>
            {view.questions.map((q) => (
              <li key={q.id}>
                {several ? (
                  <h3 className="np-h3" id={`gbp-q-${q.id}`}>
                    {q.location === 1 ? MANAGER_HEADING : MANAGER_SECOND_HEADING}
                  </h3>
                ) : null}
                <dl id={`gbp-v-${q.id}`}>
                  {q.changes.map((c) => (
                    <div key={c.field}>
                      <dt>{c.label}</dt>
                      <dd>{c.after}</dd>
                    </div>
                  ))}
                </dl>
                <form action={answerAction} aria-labelledby={several ? `gbp-q-${q.id}` : "gbp-changes-h"}>
                  <input type="hidden" name="itemId" value={q.id} />
                  {view.canApprove ? (
                    <button type="submit" name="decision" value="approve" className="np-btn np-btn-primary" aria-describedby={`gbp-v-${q.id}`}>
                      {PROFILE_SYNC_BUTTON}
                    </button>
                  ) : null}
                  <button type="submit" name="decision" value="dismiss" className="np-btn np-btn-ghost" aria-describedby={`gbp-v-${q.id}`}>
                    {CHANGES_DISMISS_BUTTON}
                  </button>
                </form>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </section>
  );
}

/** Issue #64: one off switch per permission that is on. `off` is `?gbp_off=` from the address bar. */
export function GbpPermissionsSection({ view, offAction, off }: { view: OwnerControlsView | null; offAction: Action; off?: string }): ReactElement | null {
  if (view === null) return null;
  const failed = off === "failed";
  // Never say a permission is off while it is still on.
  const done = off !== undefined && isConnectClass(off) && !view.on.some((p) => p.permission === off) ? PERMISSION_OFF_LINE[off] : null;
  if (view.on.length === 0 && !failed && !done) return null;
  return (
    <section className="gbp-ctl np-card" id="gbp-permissions" aria-labelledby="gbp-permissions-h">
      <style>{CSS}</style>
      <h2 className="np-h2" id="gbp-permissions-h">
        {PERMISSIONS_HEADING}
      </h2>
      {failed ? <Message line={MANAGER_UNAVAILABLE_LINE} error /> : done ? <Message line={done} /> : null}
      <ul>
        {view.on.map((p) => (
          <li key={p.permission}>
            <p className="gbp-ctl-words" id={`gbp-p-${p.permission}`}>
              {p.words}
            </p>
            <form action={offAction}>
              <input type="hidden" name="permission" value={p.permission} />
              <button type="submit" className="np-btn np-btn-ghost" aria-describedby={`gbp-p-${p.permission}`}>
                {PERMISSION_OFF_BUTTON[p.permission]}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * Issue #64: one new consent per permission that is off, with the approved
 * words beside an unticked box. `on` is `?gbp_on=` from the address bar.
 */
export function GbpPermissionOnSection({ view, onAction, on }: { view: PermissionOnView | null; onAction: Action; on?: string }): ReactElement | null {
  if (view === null) return null;
  const failed = on === "failed";
  // Never say it is saved while the permission is still off.
  const saved = on !== undefined && isConnectClass(on) && !view.off.some((p) => p.permission === on);
  if (view.off.length === 0 && !failed && !saved) return null;
  return (
    <section className="gbp-ctl np-card" id="gbp-turn-on" aria-labelledby="gbp-turn-on-h">
      <style>{CSS}</style>
      <h2 className="np-h2" id="gbp-turn-on-h">
        {MANAGER_HEADING}
      </h2>
      {failed ? <Message line={MANAGER_UNAVAILABLE_LINE} error /> : saved ? <Message line={CHANGES_SAVED_LINE} /> : null}
      <ul>
        {view.off.map((p) => (
          <li key={p.permission}>
            <form action={onAction}>
              <input type="hidden" name="permission" value={p.permission} />
              <label className="gbp-ctl-agree">
                <input type="checkbox" name="agree" value="yes" required />
                <span id={`gbp-on-${p.permission}`}>{p.words}</span>
              </label>
              <button type="submit" className="np-btn np-btn-primary" aria-describedby={`gbp-on-${p.permission}`}>
                {BUTTON_SAVE}
              </button>
            </form>
          </li>
        ))}
      </ul>
    </section>
  );
}
