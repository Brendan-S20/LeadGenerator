import type { FactEditView, FactFieldView, FactProvenanceView, OwnerReviewView, StructuredFactsView } from "@/app/_lib/ops/fact-edit-view";
import type { FactDraftStatus } from "@/app/_lib/sites/fact-draft";
import { BLANK_ROWS, DAY_LABEL, STRUCTURED_ERROR_TEXT, WEEK, type StructuredField } from "@/app/_lib/ops/fact-structured";

/**
 * The fact edit section on a prospect's detail page (issue #99, ADR-0039).
 * Pure, so `scripts/screenshot-fact-edits.tsx` renders it with no store.
 *
 * The form renders ONLY for a write-capable named operator (`write` carries
 * the per-session CSRF token); a read-only session sees the state, the open
 * reports and the history, and a line saying why there is no form. The form
 * POSTs to `/ops/facts/act` with the typed-slug confirm inline: a mismatch
 * saves nothing. After a save it offers Regenerate, which goes through the
 * generation console's own typed confirm.
 *
 * A paying customer (ADR-0041, INV-9 Option 1): the form is drawn, and the
 * section shows where the edit stands: awaiting the owner's confirmation,
 * with the unpublished draft needed, ready or failed. While the draft is
 * needed or failed it offers Build draft, the same regenerate act, which for
 * unconfirmed paid facts writes a draft and never touches the live site.
 */

export const FACT_EDIT_CSS = `
.ops-facts{margin:20px 0 8px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-facts h2{margin:0 0 6px}
.ops-facts h3{margin:20px 0 8px;font-size:16px}
.ops-facts .ops-facts-stage{margin:0 0 12px;line-height:1.5}
.ops-facts .ops-facts-banner{margin:0 0 12px;padding:10px 12px;border-left:4px solid var(--np-ink);font-weight:700;line-height:1.45}
.ops-facts .ops-facts-banner.bad{border-left-color:var(--np-danger)}
.ops-facts .ops-facts-owner{margin:0 0 12px;padding:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);line-height:1.5}
.ops-facts .ops-facts-owner strong{display:block}
.ops-facts .ops-facts-stale{display:inline-block;margin-right:6px;padding:2px 8px;border-radius:999px;background:var(--np-danger);color:#fff;
  font-size:12px;font-weight:800}
.ops-facts .ops-facts-ok{display:inline-block;margin-right:6px;padding:2px 8px;border-radius:999px;border:1px solid var(--np-line);
  font-size:12px;font-weight:800}
.ops-facts .ops-facts-grid{display:grid;grid-template-columns:1fr;gap:14px}
@media (min-width:1024px){.ops-facts .ops-facts-grid{grid-template-columns:1fr 1fr}}
.ops-facts label{display:block;font-weight:800;margin-bottom:4px}
.ops-facts .ops-facts-hint{display:block;margin:0 0 4px;font-size:13px;line-height:1.4;color:var(--np-muted,inherit)}
.ops-facts input[type=text],.ops-facts textarea,.ops-facts select{box-sizing:border-box;width:100%;min-height:40px;padding:8px 10px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-s);background:var(--np-surface);font:inherit;color:inherit}
.ops-facts textarea{min-height:96px;resize:vertical}
.ops-facts .ops-facts-wide{grid-column:1/-1}
.ops-facts .ops-facts-row{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-top:16px}
.ops-facts .ops-facts-row>div{flex:1 1 220px;min-width:0}
.ops-facts button{display:inline-flex;align-items:center;min-height:40px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-facts button.quiet{background:var(--np-surface);color:var(--np-ink)}
.ops-facts form{margin:0}
.ops-facts .ops-facts-report{margin:0 0 10px;padding:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ops-facts .ops-facts-report p{margin:0 0 6px;line-height:1.45}
.ops-facts .ops-facts-report .ops-facts-row{margin-top:8px}
.ops-facts .ops-facts-check{display:flex;gap:8px;align-items:center;font-weight:700}
.ops-facts .ops-facts-check input{width:20px;height:20px}
.ops-facts ol.ops-facts-history{margin:0;padding-left:20px}
.ops-facts ol.ops-facts-history li{margin:0 0 8px;line-height:1.45;overflow-wrap:anywhere}
.ops-facts ol.ops-facts-history li.hit{font-weight:700}
.ops-facts fieldset{margin:0;padding:0;border:0;min-width:0}
.ops-facts legend{font-weight:800;margin-bottom:4px;padding:0}
.ops-facts .ops-days{display:grid;gap:8px;margin:0;padding:0;list-style:none}
.ops-facts .ops-day{display:grid;grid-template-columns:110px minmax(0,1fr) minmax(0,1fr) minmax(0,1fr);gap:8px;align-items:center}
.ops-facts .ops-day .ops-day-name{font-weight:700}
.ops-facts .ops-day label{font-weight:600;font-size:12px;margin:0}
.ops-facts input[type=time]{box-sizing:border-box;width:100%;min-height:40px;padding:6px 8px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font:inherit;color:inherit}
.ops-facts .ops-rows{display:grid;gap:6px;margin:0;padding:0;list-style:none}
.ops-facts .ops-pair{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.4fr);gap:6px}
@media (max-width:640px){
  .ops-facts .ops-day{grid-template-columns:1fr 1fr;grid-template-areas:"name mode" "open close"}
  .ops-facts .ops-day .ops-day-name{grid-area:name}
  .ops-facts .ops-day .ops-day-mode{grid-area:mode}
  .ops-facts .ops-pair{grid-template-columns:1fr}
}
.ops-facts .ops-prov{width:100%;border-collapse:collapse;font-size:13px}
.ops-facts .ops-prov th,.ops-facts .ops-prov td{padding:8px 10px;border-bottom:1px solid var(--np-line);text-align:left;vertical-align:top}
.ops-facts .ops-prov th{font-size:11px;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-facts .ops-prov td{overflow-wrap:anywhere;white-space:pre-line}
@media (max-width:640px){
  .ops-facts .ops-prov thead{display:none}
  .ops-facts .ops-prov tr{display:block;padding:8px 0;border-bottom:1px solid var(--np-line)}
  .ops-facts .ops-prov td{display:block;border:0;padding:2px 0}
  .ops-facts .ops-prov td::before{content:attr(data-label) ": ";font-weight:700;color:var(--np-ink-muted)}
}
`;

const FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Detroit" });

const BANNERS: Readonly<Record<string, { text: string; bad: boolean }>> = {
  saved: { text: "Saved. The site still shows the old facts until it is regenerated.", bad: false },
  saved_paid: {
    text: "Saved. The live site keeps the facts the owner last confirmed. Build the draft next; the owner then confirms it on their account page, and only then does it go live.",
    bad: false,
  },
  confirm_mismatch: { text: "Nothing saved. The slug you typed did not match.", bad: true },
  stale_form: { text: "Nothing saved. The facts changed after this page loaded. Reload and make the edit again.", bad: true },
  no_change: { text: "Nothing saved. No field changed.", bad: true },
  invalid_value: { text: "Nothing saved. A value is not in the form the hint asks for.", bad: true },
  field_not_editable: { text: "Nothing saved. That fact changes only after the owner claims the site.", bad: true },
  source_not_allowed: { text: "Nothing saved. Pick where the new facts came from.", bad: true },
  correction_not_open: { text: "Nothing saved. That report is not open for this tenant.", bad: true },
  correction_needs_source: { text: "That report names the practice area. Resolve it below with the source you checked.", bad: true },
  change_request_not_open: { text: "Nothing saved. That change request is not open for this tenant.", bad: true },
  ledger_failed: { text: "Nothing saved. The edit could not be recorded, so the facts were not changed.", bad: true },
  facts_unsaved: { text: "The edit was recorded, but the facts did not save. The history marks it as not in the record. Try again.", bad: true },
  unavailable: { text: "Nothing saved. The fact store could not be read.", bad: true },
  paid_tenant_held: { text: "Nothing saved. Fact edits on a paying customer are on hold for now.", bad: true },
  resolve_unconfirmed: { text: "Nothing resolved. Tick the box to confirm.", bad: true },
  resolved_no_change_needed: { text: "Report resolved: no change needed. The owner confirms the facts again on their account page.", bad: false },
  resolved_facts_updated: { text: "Report resolved: facts updated. The owner confirms the new facts on their account page.", bad: false },
  no_record: { text: "Nothing saved. There is no record to edit.", bad: true },
  // Issue #170: the structured inputs' own checks, before anything is written.
  ...Object.fromEntries(Object.entries(STRUCTURED_ERROR_TEXT).map(([code, text]) => [code, { text, bad: true }])),
};

export function factEditBanner(code: string | null): { text: string; bad: boolean } | null {
  return code ? (BANNERS[code] ?? null) : null;
}

function ownerLine(owner: OwnerReviewView): { stale: boolean; text: string } {
  switch (owner.facts) {
    case "confirmed":
      return {
        stale: false,
        text: `The owner confirmed these facts${owner.confirmedAt ? ` on ${FMT.format(new Date(owner.confirmedAt))}` : ""}.`,
      };
    case "needs_rebuild":
      return {
        stale: true,
        text: "The facts changed after the site was built, so the owner's review no longer holds. Regenerate the site; their account page then asks them to confirm the new facts.",
      };
    case "needs_owner":
      return { stale: true, text: "The owner has not confirmed the facts on record. Their account page asks them to." };
    case "held":
      return { stale: true, text: "An owner report is open, so checkout and publishing wait. Resolve it below." };
    case "off":
      return { stale: false, text: "The owner confirm step is off." };
    case "unavailable":
      return { stale: true, text: "The owner's review could not be read." };
  }
}

const PUBLISH_LINE: Readonly<Record<OwnerReviewView["publish"], string>> = {
  current: "The owner's page review matches the served site.",
  stale: "The owner's page review is for an earlier build. They review the pages again before publishing.",
  none: "The owner has not reviewed the pages for publishing.",
  unknown: "The owner's page review could not be read.",
};

/** ADR-0041: a paid tenant's edit, after the save. */
const DRAFT_LINE: Readonly<Record<FactDraftStatus, { label: string; text: string; stale: boolean }>> = {
  not_needed: { label: "Live matches", text: "The live site was built from the facts on record. No draft is waiting.", stale: false },
  needed: {
    label: "Awaiting owner confirm",
    text: "The facts changed and no draft of them is built yet. Build the draft; the live site keeps the facts the owner last confirmed.",
    stale: true,
  },
  ready: {
    label: "Awaiting owner confirm",
    text: "Draft ready. It is unpublished and no host serves it. The owner's account page asks them to confirm the new facts; when they do, the draft replaces the live site.",
    stale: true,
  },
  failed: {
    label: "Draft failed",
    text: "The last draft build since this edit was discarded (see Generation controls). The live site is unchanged and the owner is not asked to confirm. Fix the cause, then build the draft again.",
    stale: true,
  },
};

const PLACEMENT: Readonly<Record<string, string>> = {
  current: "in the current record",
  replaced: "replaced by a later edit",
  not_in_record: "not in the record",
};

export function FactEditSection({
  slug,
  view,
  write,
  banner,
  savedEditId = null,
  linkRequestId = null,
  auditNote = null,
  correctionUnresolved = false,
}: {
  slug: string;
  view: FactEditView;
  write: { readonly csrf: string } | null;
  banner: { text: string; bad: boolean } | null;
  savedEditId?: string | null;
  /** `?cr=<id>` from the change request queue: preselects the request and the source. */
  linkRequestId?: string | null;
  auditNote?: string | null;
  correctionUnresolved?: boolean;
}) {
  if (view.kind !== "ready") {
    return (
      <section id="facts" className="ops-facts" aria-label="Facts">
        <style>{FACT_EDIT_CSS}</style>
        <h2 className="np-h3">Facts</h2>
        <p className="ops-note" style={{ margin: 0 }}>
          {view.kind === "no_record" ? "No prospect record for this slug, so there are no facts to edit." : "The facts could not be read."}
        </p>
      </section>
    );
  }

  const claimed = view.stage === "post_claim";
  const requests = view.changeRequests ?? [];
  const linked = linkRequestId && requests.some((r) => r.id === linkRequestId) ? linkRequestId : null;
  const owner = view.owner ? ownerLine(view.owner) : null;
  const saved = savedEditId ? view.history?.find((h) => h.edit.id === savedEditId) : undefined;
  const draft = view.paid && view.draft ? DRAFT_LINE[view.draft] : null;
  const buildDraft = view.paid && (view.draft === "needed" || view.draft === "failed");
  // Issue #170: which list facts this form draws as structured inputs (hours only when the record's keys are all weekdays).
  const structuredDrawn: StructuredField[] = view.structured
    ? (["hours", "serviceArea", "services", "licenses"] as const).filter(
        (k) => view.fields.some((f) => f.key === k) && (k !== "hours" || view.structured?.hours !== null),
      )
    : [];

  return (
    <section id="facts" className="ops-facts" aria-label="Facts">
      <style>{FACT_EDIT_CSS}</style>
      <h2 className="np-h3">Facts</h2>
      <p className="ops-facts-stage">
        {view.held ? (
          <>
            <strong>Paying customer.</strong> Fact edits are on hold here. The owner can still report a wrong fact, and you can
            resolve the report below.
          </>
        ) : view.paid ? (
          <>
            <strong>Paying customer.</strong> An edit here is a correction on the owner's word. The live site keeps the facts the owner
            last confirmed. After a save, build the draft: it is an unpublished version, and it replaces the live site only after the owner
            confirms the new facts on their account page. You cannot confirm for them.
          </>
        ) : claimed ? (
          <>
            <strong>Claimed.</strong> An edit here is a correction on the owner's word. It is recorded, and the owner confirms the new
            facts on their account page before a plan or a publish. You cannot confirm for them.
          </>
        ) : (
          <>
            <strong>Before claim.</strong> Edit only what the business publishes about itself, and name where you found it. Never a
            Google listing.
          </>
        )}
      </p>

      {banner ? (
        <p className={`ops-facts-banner${banner.bad ? " bad" : ""}`} role={banner.bad ? "alert" : "status"}>
          {banner.text}
          {saved ? ` Changed: ${saved.fieldLabels.join(", ")}.` : ""}
        </p>
      ) : null}
      {correctionUnresolved ? (
        <p className="ops-facts-banner bad" role="alert">
          The edit saved, but the owner's report did not resolve. Resolve it below.
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-facts-banner bad" role="alert">
          {auditNote}
        </p>
      ) : null}
      {write && (view.paid ? buildDraft : saved) ? (
        <form action="/ops/generation/act" method="post" className="ops-facts-row" style={{ marginTop: 0, marginBottom: 12 }}>
          <input type="hidden" name="action" value="regenerate" />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <button type="submit">{view.paid ? "Build draft" : "Regenerate site"}</button>
        </form>
      ) : null}

      {draft ? (
        <div className="ops-facts-owner" aria-label="Facts edit draft">
          <strong>Facts edit</strong>
          <span className={draft.stale ? "ops-facts-stale" : "ops-facts-ok"}>{draft.label}</span>
          {draft.text}
        </div>
      ) : null}

      {owner && view.owner ? (
        <div className="ops-facts-owner" aria-label="Owner review">
          <strong>Owner review</strong>
          <span className={owner.stale ? "ops-facts-stale" : "ops-facts-ok"}>{owner.stale ? "Stale" : "Current"}</span>
          {owner.text}
          <br />
          {PUBLISH_LINE[view.owner.publish]}
        </div>
      ) : null}

      {view.corrections && view.corrections.length > 0 ? (
        <>
          <h3>Open owner reports</h3>
          {view.corrections.map((c) => (
            <div key={c.id} className="ops-facts-report">
              <p>
                <strong>Reported {FMT.format(new Date(c.reportedAt))}</strong>: {c.fields.length > 0 ? c.fields.join(", ") : "no fact named"}
              </p>
              {c.note ? <p className="ops-note">{c.note}</p> : null}
              {write ? (
                <form action="/ops/facts/act" method="post" className="ops-facts-row">
                  <input type="hidden" name="action" value="resolve_correction" />
                  <input type="hidden" name="slug" value={slug} />
                  <input type="hidden" name="id" value={c.id} />
                  <input type="hidden" name="csrf" value={write.csrf} />
                  <div>
                    <label htmlFor={`res-${c.id}`}>Outcome</label>
                    <select id={`res-${c.id}`} name="resolution" defaultValue="no_change_needed">
                      <option value="no_change_needed">I checked: no change needed</option>
                      <option value="facts_updated">The facts were updated</option>
                    </select>
                  </div>
                  {c.namesArea ? (
                    <div>
                      <label htmlFor={`src-${c.id}`}>Source you checked</label>
                      <select id={`src-${c.id}`} name="verifiedSource" defaultValue="">
                        <option value="" disabled>
                          Pick one
                        </option>
                        {view.practiceAreaSources.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                  <label className="ops-facts-check">
                    <input type="checkbox" name="confirm" value="1" /> Resolve this report
                  </label>
                  <button type="submit" className="quiet">
                    Resolve
                  </button>
                </form>
              ) : null}
            </div>
          ))}
        </>
      ) : null}

      {view.provenance ? <ProvenanceTable rows={view.provenance} owner={view.owner} claimed={claimed} /> : null}

      {view.held ? (
        <p className="ops-facts-banner" role="note">
          Fact edits on a paying customer are on hold until the rebuild and confirm order is worked out (INV-9, ruled 2026-10-28).
        </p>
      ) : write ? (
        <form action="/ops/facts/act" method="post" aria-label="Edit facts">
          <input type="hidden" name="action" value="edit" />
          <input type="hidden" name="slug" value={slug} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <input type="hidden" name="factsVersion" value={view.factsVersion} />
          <h3>Edit facts</h3>
          {structuredDrawn.length > 0 ? <input type="hidden" name="s_fields" value={structuredDrawn.join(",")} /> : null}
          <div className="ops-facts-grid">
            {view.fields.map((f) =>
              view.structured && structuredDrawn.includes(f.key as StructuredField) ? (
                <StructuredInput key={f.key} field={f} data={view.structured} />
              ) : (
              <div key={f.key} className={f.key === "description" || f.key === "services" ? "ops-facts-wide" : undefined}>
                <label htmlFor={`f-${f.key}`}>{f.label}</label>
                {f.hint ? (
                  <span className="ops-facts-hint" id={`h-${f.key}`}>
                    {f.hint}
                  </span>
                ) : null}
                {f.multiline ? (
                  <textarea id={`f-${f.key}`} name={`f_${f.key}`} defaultValue={f.value} aria-describedby={f.hint ? `h-${f.key}` : undefined} />
                ) : (
                  <input type="text" id={`f-${f.key}`} name={`f_${f.key}`} defaultValue={f.value} aria-describedby={f.hint ? `h-${f.key}` : undefined} />
                )}
              </div>
              ),
            )}
          </div>
          <div className="ops-facts-row">
            <div>
              <label htmlFor="fact-source">Where the new facts came from</label>
              <select id="fact-source" name="source" defaultValue={linked ? "owner_change_request" : ""} required>
                <option value="" disabled>
                  Pick one
                </option>
                {view.sources.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </div>
            {claimed ? (
              <>
                <div>
                  <label htmlFor="fact-correction">Owner report this answers</label>
                  <select id="fact-correction" name="correctionId" defaultValue="">
                    <option value="">None</option>
                    {(view.corrections ?? [])
                      .filter((c) => !c.namesArea)
                      .map((c) => (
                        <option key={c.id} value={c.id}>
                          {FMT.format(new Date(c.reportedAt))}: {c.fields.join(", ") || "no fact named"}
                        </option>
                      ))}
                  </select>
                </div>
                <div>
                  <label htmlFor="fact-request">Change request this answers</label>
                  <select id="fact-request" name="changeRequestId" defaultValue={linked ?? ""}>
                    <option value="">None</option>
                    {requests.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.summary}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            ) : null}
          </div>
          <div className="ops-facts-row">
            <div>
              <label htmlFor="fact-typed-slug">Type the slug to save</label>
              <input type="text" id="fact-typed-slug" name="typedSlug" autoComplete="off" spellCheck={false} placeholder={slug} />
            </div>
            <button type="submit">Save facts</button>
          </div>
        </form>
      ) : (
        <p className="ops-note">Sign in as a named operator to edit facts or resolve a report. This session is read only.</p>
      )}

      <h3>Edit history</h3>
      {view.history === null ? (
        <p className="ops-note">The edit history could not be read.</p>
      ) : view.history.length === 0 ? (
        <p className="ops-note">No fact edits yet.</p>
      ) : (
        <ol className="ops-facts-history">
          {view.history.map((h) => (
            <li key={h.edit.id} id={`edit-${h.edit.id}`} className={h.edit.id === savedEditId ? "hit" : undefined}>
              {FMT.format(new Date(h.edit.createdAt))}, {h.edit.operatorName}: {h.fieldLabels.join(", ")}. Source: {h.sourceLabel}.{" "}
              {h.edit.changeRequestId ? "Answers a change request. " : ""}
              {h.edit.correctionId ? "Answers an owner report. " : ""}
              <span className="ops-note">
                Edit {h.edit.id.slice(0, 8)}, {PLACEMENT[h.placement]}.
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Issue #170: each fact on record, where it came from, and whether the business has confirmed it. */
function ProvenanceTable({ rows, owner, claimed }: { rows: readonly FactProvenanceView[]; owner: OwnerReviewView | null; claimed: boolean }) {
  const status = !claimed
    ? "Unconfirmed: not claimed yet"
    : owner?.facts === "confirmed"
      ? "Confirmed by the business"
      : owner?.facts === "off"
        ? "Confirm step off"
        : "Unconfirmed: waiting on the business";
  return (
    <>
      <h3>Facts on record</h3>
      {rows.length === 0 ? (
        <p className="ops-note">No editable fact holds a value yet.</p>
      ) : (
        <table className="ops-prov">
          <thead>
            <tr>
              <th scope="col">Fact</th>
              <th scope="col">Value</th>
              <th scope="col">Source</th>
              <th scope="col">Verification</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td data-label="Fact">{r.label}</td>
                <td data-label="Value">{r.value}</td>
                <td data-label="Source">
                  {r.source ? `${r.source}${r.editedAt ? `, ${FMT.format(new Date(r.editedAt))}` : ""}${r.editedBy ? `, by ${r.editedBy}` : ""}` : "The request or the import that made the record"}
                </td>
                <td data-label="Verification">{status}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

/** Issue #170: one list fact as structured inputs. Blank rows are for adding; clearing a row removes it. */
function StructuredInput({ field, data }: { field: FactFieldView; data: StructuredFactsView }) {
  const hint = "Clear a row to remove it. A duplicate is refused before anything is saved.";
  if (field.key === "hours" && data.hours) {
    const hours = data.hours;
    return (
      <fieldset className="ops-facts-wide">
        <legend>{field.label}</legend>
        <span className="ops-facts-hint">Each day: open with its times, closed, or not listed. A day must close after it opens; hours past midnight are not supported.</span>
        <ul className="ops-days">
          {WEEK.map((day) => {
            const d = hours[day];
            return (
              <li key={day} className="ops-day">
                <span className="ops-day-name" id={`d-${day}`}>
                  {DAY_LABEL[day]}
                </span>
                <select className="ops-day-mode" name={`s_hours_${day}_mode`} defaultValue={d.mode} aria-labelledby={`d-${day}`}>
                  <option value="open">Open</option>
                  <option value="closed">Closed</option>
                  <option value="none">Not listed</option>
                  {d.kept !== null ? <option value="keep">Keep: {d.kept}</option> : null}
                </select>
                <label>
                  Opens
                  <input type="time" name={`s_hours_${day}_open`} defaultValue={d.open} aria-label={`${DAY_LABEL[day]} opens`} />
                </label>
                <label>
                  Closes
                  <input type="time" name={`s_hours_${day}_close`} defaultValue={d.close} aria-label={`${DAY_LABEL[day]} closes`} />
                </label>
              </li>
            );
          })}
        </ul>
      </fieldset>
    );
  }
  if (field.key === "serviceArea") {
    const rows = [...data.areas, ...Array.from({ length: BLANK_ROWS }, () => "")];
    return (
      <fieldset>
        <legend>{field.label}</legend>
        <span className="ops-facts-hint">One place per box. {hint}</span>
        <ul className="ops-rows">
          {rows.map((v, i) => (
            <li key={i}>
              <input type="text" name="s_area" defaultValue={v} aria-label={`Service area ${i + 1}`} />
            </li>
          ))}
        </ul>
      </fieldset>
    );
  }
  if (field.key === "services") {
    const rows = [...data.services, ...Array.from({ length: BLANK_ROWS }, () => ({ name: "", description: "" }))];
    return (
      <fieldset className="ops-facts-wide">
        <legend>{field.label}</legend>
        <span className="ops-facts-hint">A name, and a short description if you have one. {hint}</span>
        <ul className="ops-rows">
          {rows.map((v, i) => (
            <li key={i} className="ops-pair">
              <input type="text" name="s_service_name" defaultValue={v.name} aria-label={`Service ${i + 1} name`} placeholder="Name" />
              <input type="text" name="s_service_desc" defaultValue={v.description} aria-label={`Service ${i + 1} description`} placeholder="Description (optional)" />
            </li>
          ))}
        </ul>
      </fieldset>
    );
  }
  const rows = [...data.licenses, ...Array.from({ length: BLANK_ROWS }, () => ({ kind: "", number: "" }))];
  return (
    <fieldset>
      <legend>{field.label}</legend>
      <span className="ops-facts-hint">The kind, and the number if there is one. {hint}</span>
      <ul className="ops-rows">
        {rows.map((v, i) => (
          <li key={i} className="ops-pair">
            <input type="text" name="s_license_kind" defaultValue={v.kind} aria-label={`License ${i + 1} kind`} placeholder="Kind" />
            <input type="text" name="s_license_number" defaultValue={v.number} aria-label={`License ${i + 1} number`} placeholder="Number (optional)" />
          </li>
        ))}
      </ul>
    </fieldset>
  );
}
