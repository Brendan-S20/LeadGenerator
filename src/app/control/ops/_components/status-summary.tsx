import {
  billingLabel,
  factsLabel,
  pagesLabel,
  siteLabel,
  SITE_VISIBILITY_NOTE,
  stageLabel,
  type StatusModel,
} from "@/app/_lib/status/model";

/**
 * The four status dimensions for one business, as the status model words
 * them (issue #168): stage, site, approval and billing, each on its own
 * line so no screen folds them into one "live" label. Pure.
 */
export const STATUS_SUMMARY_CSS = `
.ops-status{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin:0 0 20px;padding:0}
.ops-status div{border:1px solid var(--np-line);border-radius:var(--np-radius-s);padding:10px 12px;background:var(--np-surface)}
.ops-status dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-status dd{margin:4px 0 0;font-size:15px;font-weight:800;line-height:1.3}
.ops-status .ops-status-note{display:block;margin-top:2px;font-size:12px;font-weight:600;color:var(--np-ink-muted)}
`;

export function StatusSummary({ model }: { model: StatusModel | null }) {
  if (model === null) {
    return (
      <p className="ops-err" data-status="unread">
        The status could not be read: the publish record or the plan read failed. Nothing below should be read as current.
      </p>
    );
  }
  const siteNote = [SITE_VISIBILITY_NOTE[model.site.visibility], model.site.cause].filter((n): n is string => n !== null).join("; ");
  return (
    <dl className="ops-status" aria-label="Status">
      <div>
        <dt>Stage</dt>
        <dd data-stage={model.stage}>{stageLabel(model.stage)}</dd>
      </div>
      <div>
        <dt>Site</dt>
        <dd data-site={model.site.visibility}>
          {siteLabel(model.site)}
          {siteNote ? <span className="ops-status-note">{siteNote}</span> : null}
        </dd>
      </div>
      <div>
        <dt>Approval</dt>
        <dd>
          {factsLabel(model.approval.facts)}
          <span className="ops-status-note">{pagesLabel(model.approval.pages)}</span>
        </dd>
      </div>
      <div>
        <dt>Billing</dt>
        <dd data-billing={model.billing.status}>
          {billingLabel(model.billing)}
          {model.billing.mode === "live" ? <span className="ops-status-note">live money</span> : null}
        </dd>
      </div>
    </dl>
  );
}
