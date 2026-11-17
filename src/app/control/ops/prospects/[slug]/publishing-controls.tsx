import type { Readiness } from "@/app/_lib/publish/outreach";
import { OPERATOR_UNPUBLISH_CAUSES } from "@/app/_lib/publish/publish";
import type { WriteControlsContext } from "./generation-controls";
import { READINESS_TEXT, TAKE_OFFLINE_REASONS } from "./publishing-copy";

/**
 * Publish and Take offline on a prospect's page (issue #98, the ADR-0034
 * amendment). The readiness dry run shows for every session; the two forms
 * only for a write-capable named operator (`write` carries the per-session
 * CSRF token). Both forms post to `/ops/publishing/act` with the slug typed
 * by hand: the handler writes nothing unless it matches.
 */

export const PUBLISHING_CONTROLS_CSS = `
.ops-pub{margin:12px 0 8px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-pub h3{margin:0 0 6px;font-size:16px}
.ops-pub .ops-pub-banner{margin:0 0 10px;font-weight:700;line-height:1.45}
.ops-pub .ops-pub-ready{margin:0 0 10px;font-weight:700}
.ops-pub .ops-pub-ok{color:var(--np-ink)}
.ops-pub table{width:100%;border-collapse:collapse;margin:0 0 12px;font-size:14px}
.ops-pub th,.ops-pub td{padding:8px 6px;border-bottom:1px solid var(--np-line);text-align:left;vertical-align:top}
.ops-pub td.ops-pub-mark{width:84px;white-space:nowrap}
.ops-pub code{font-size:12px;overflow-wrap:anywhere}
.ops-pub .ops-pub-forms{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;margin-top:8px}
.ops-pub form{margin:0;padding:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ops-pub label{display:block;font-weight:700;margin:0 0 4px}
.ops-pub input[type=text]{display:block;width:100%;max-width:340px;min-height:40px;padding:0 10px;border:1.5px solid var(--np-edge);border-radius:var(--np-radius-s);font:inherit}
.ops-pub fieldset{border:0;margin:0 0 10px;padding:0}
.ops-pub fieldset label{display:flex;gap:8px;align-items:center;min-height:36px;font-weight:600}
.ops-pub button{display:inline-flex;align-items:center;min-height:40px;margin-top:10px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-pub button.ops-pub-danger{border-color:var(--np-danger);background:var(--np-danger)}
.ops-pub button:disabled{opacity:.4;cursor:not-allowed}
@media (min-width:1024px){.ops-pub .ops-pub-forms{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

function readyLine(r: Readiness): string {
  if (r.status === "live") return "The site is public now (outreach or customer-approved; the status block above says which).";
  return (r.path === "outreach" ? r.outreachReady : r.ownerReady) ? "Ready to publish." : "Not ready.";
}

const mark = (blocks: boolean) => (blocks ? <span className="ops-err">blocks</span> : <span className="ops-none">no</span>);

export function PublishingControls({
  slug,
  readiness,
  write,
  banner,
  auditNote = null,
}: {
  slug: string;
  readiness: Readiness | null;
  write: WriteControlsContext | null;
  banner: string | null;
  auditNote?: string | null;
}) {
  const live = readiness?.status === "live" || readiness?.status === "publishing";
  // Issue #251: a paused site (a billing pause, or an earlier hold) can still take a hold or a
  // take-down. It records the reason so a plan resume does not put the site back up.
  const paused = readiness?.status === "paused";
  return (
    <section className="ops-pub" aria-label="Publish controls">
      <style>{PUBLISHING_CONTROLS_CSS}</style>
      {banner ? (
        <p className="ops-pub-banner" role="status">
          {banner}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-gen-audit" role="alert">
          {auditNote}
        </p>
      ) : null}
      <h3>Readiness (dry run, nothing written)</h3>
      {readiness === null ? (
        <p className="ops-err">The readiness check could not run.</p>
      ) : (
        <>
          <p className="ops-pub-ready">
            Publish path now: {readiness.path === "outreach" ? "outreach (no owner yet)" : "owner review (claimed)"}. {readyLine(readiness)}
          </p>
          {readiness.blockers.length === 0 ? (
            <p className="ops-note">No blockers on either path.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th scope="col">Blocker</th>
                  <th scope="col">Outreach</th>
                  <th scope="col">Owner</th>
                </tr>
              </thead>
              <tbody>
                {readiness.blockers.map((b) => (
                  <tr key={b.code}>
                    <td>
                      {READINESS_TEXT[b.code]} <code>{b.code}</code>
                      {b.code === "qa_blocked" && readiness.rules.length > 0 ? (
                        <>
                          <br />
                          <code>{readiness.rules.join(", ")}</code>
                        </>
                      ) : null}
                    </td>
                    <td className="ops-pub-mark">{mark(b.outreach)}</td>
                    <td className="ops-pub-mark">{mark(b.owner)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
      {write === null ? (
        <p className="ops-note" style={{ margin: 0 }}>
          Sign in as a named operator to publish this site or take it offline. This session is read only.
        </p>
      ) : (
        <div className="ops-pub-forms">
          <form action="/ops/publishing/act" method="post">
            <h3>Publish</h3>
            <p className="ops-note">
              {readiness?.path === "owner"
                ? "Publishes the pages the owner reviewed. Refused unless the owner's review matches this version."
                : "Publishes this site before the business has bought it. Every page carries a link to ask for removal."}
            </p>
            <input type="hidden" name="action" value="publish" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <label htmlFor="pub-typed">Type {slug} to confirm</label>
            <input id="pub-typed" type="text" name="typedSlug" autoComplete="off" spellCheck={false} required />
            <button type="submit">Publish</button>
          </form>
          <form action="/ops/publishing/act" method="post">
            <h3>Take offline</h3>
            <p className="ops-note">
              {live
                ? "The public address goes back to asking for the share link. Billing is not touched."
                : paused
                  ? "The site is already offline. This records the reason, so it stays offline when the plan resumes. Billing is not touched."
                  : "The site is not live, so there is nothing to take offline."}
            </p>
            <input type="hidden" name="action" value="take_offline" />
            <input type="hidden" name="slug" value={slug} />
            <input type="hidden" name="csrf" value={write.csrf} />
            <fieldset>
              <legend className="ops-note">Reason</legend>
              {OPERATOR_UNPUBLISH_CAUSES.map((c, i) => (
                <label key={c}>
                  <input type="radio" name="cause" value={c} defaultChecked={i === 0} required />
                  {TAKE_OFFLINE_REASONS[c]}
                </label>
              ))}
            </fieldset>
            <label htmlFor="off-typed">Type {slug} to confirm</label>
            <input id="off-typed" type="text" name="typedSlug" autoComplete="off" spellCheck={false} required />
            <button type="submit" className="ops-pub-danger" disabled={!live && !paused}>
              Take offline
            </button>
          </form>
        </div>
      )}
    </section>
  );
}
