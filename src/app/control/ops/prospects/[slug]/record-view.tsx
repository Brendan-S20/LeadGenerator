import type { ReactNode } from "react";
import { BUSINESS_TABS, recordHref, type BusinessTab, type NextAction } from "@/app/_lib/ops/business-list";
import type { ActivityEntry } from "@/app/_lib/ops/business-activity";
import type { BusinessIndexEntry, InboxRow } from "@/app/_lib/ops/request-inbox";
import type { DomainStatus } from "@/app/_lib/ops/site-status";
import { billingLabel, factsLabel, pagesLabel, siteLabel, SITE_VISIBILITY_NOTE, stageLabel, type StatusModel } from "@/app/_lib/status/model";
import { INBOX_CSS, RequestItem } from "@/app/control/ops/requests/inbox-view";

/**
 * The business record's frame (issue #170): the header that answers what is
 * public, what the business approved, what is paid and the next safe action,
 * then seven tabs (Overview, Facts, Site, Requests, Photos, Billing & domain,
 * Activity) as plain GET links on the same address (`?tab=`). The record
 * stays at /ops/prospects/<slug>, so every link and every act route's
 * redirect into it keeps working. Pure.
 */

export const RECORD_CSS = `
.br-back{margin:0 0 8px;font-size:13px}
.br-head{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:10px 24px;margin:0 0 14px}
.br-head h1{margin:0;font-size:var(--np-h2);line-height:1.2;font-weight:800;overflow-wrap:anywhere}
.br-url{margin:4px 0 0;font-size:14px;overflow-wrap:anywhere}
.br-next{display:flex;flex-direction:column;align-items:flex-start;gap:4px}
.br-next .br-next-label{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.br-next .ops-btn{white-space:normal;text-align:left;height:auto;padding:8px 14px}
.br-next .late{color:var(--np-danger);font-weight:800}
.br-next .br-next-wait{font-size:14px;font-weight:600;line-height:1.4;color:var(--np-ink)}
.br-tabs{display:flex;flex-wrap:wrap;gap:2px 16px;margin:6px 0 18px;padding:0;list-style:none;border-bottom:1px solid var(--np-line)}
.br-tabs a{display:inline-flex;align-items:center;min-height:40px;padding:0 2px;font-size:14px;font-weight:700;text-decoration:none;
  color:var(--np-ink-muted);border-bottom:3px solid transparent;margin-bottom:-1px}
.br-tabs a:hover{color:var(--np-ink)}
.br-tabs a[aria-current="page"]{color:var(--np-ink);border-bottom-color:var(--np-accent)}
.br-tabs .ops-count{margin-left:4px;font-variant-numeric:tabular-nums;font-weight:600}
.br-answers{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:10px;margin:0 0 20px;padding:0}
.br-answers div{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:12px 14px;background:var(--np-surface)}
.br-answers dt{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted)}
.br-answers dd{margin:4px 0 0;font-size:15px;font-weight:800;line-height:1.35;overflow-wrap:anywhere}
.br-answers .br-note{display:block;margin-top:2px;font-size:12px;font-weight:600;color:var(--np-ink-muted)}
.br-links{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 20px;padding:0;list-style:none}
.br-panel h2{margin:24px 0 10px}
.br-panel h2:first-child{margin-top:0}
.br-trail{margin:0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.br-trail li{display:grid;grid-template-columns:170px 96px minmax(0,1fr);gap:4px 14px;padding:10px 14px;border-bottom:1px solid var(--np-line);font-size:13px;line-height:1.45}
.br-trail li:last-child{border-bottom:none}
.br-trail .br-when{font-variant-numeric:tabular-nums;color:var(--np-ink-muted);font-weight:600}
@media (max-width:640px){.br-trail li{grid-template-columns:1fr auto}.br-trail .br-what{grid-column:1/-1}}
`;

const STAMP = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Detroit" });

/** The tab to open: `?tab=`, else the tab a write route's result belongs to, else Overview. */
export function tabFromQuery(q: Readonly<Record<string, string | string[] | undefined>>): BusinessTab {
  const tab = typeof q.tab === "string" ? q.tab : null;
  if (tab && BUSINESS_TABS.some((t) => t.id === tab)) return tab as BusinessTab;
  const has = (k: string) => q[k] !== undefined;
  if (has("facts") || has("cr") || has("correction") || has("edit")) return "facts";
  if (has("domain")) return "billing";
  if (has("gen") || has("spent") || has("notice") || has("kept") || has("takedown") || has("pub") || has("requests") || has("pack") || has("link") || has("preview_email")) {
    return "site";
  }
  return "overview";
}

/** The public address, when a visitor can reach the site: its own domain once verified with an issued cert, else the platform host. */
export function publicUrlOf(slug: string, visibility: string | null, domain: DomainStatus | null, root: string): string | null {
  if (visibility !== "outreach" && visibility !== "customer_live") return null;
  if (domain?.kind === "set" && domain.status === "verified" && domain.ssl === "issued") return `https://${domain.domain}`;
  return `https://${slug}.${root}`;
}

export function RecordHeader({
  name,
  publicUrl,
  next,
  aside,
}: {
  name: string;
  publicUrl: string | null;
  next: NextAction | null;
  aside: ReactNode;
}) {
  return (
    <>
      <p className="br-back">
        <a href="/ops/businesses">All businesses</a>
      </p>
      <div className="br-head">
        <div style={{ minWidth: 0 }}>
          <h1>{name}</h1>
          <p className="br-url">
            {publicUrl ? (
              <>
                Public at <a href={publicUrl}>{publicUrl.replace(/^https:\/\//, "")}</a>
              </>
            ) : (
              <span className="ops-none">No public address: nothing is served to visitors.</span>
            )}
          </p>
          <div style={{ marginTop: 6 }}>{aside}</div>
        </div>
        {next ? (
          <div className="br-next">
            <span className="br-next-label">Next safe action</span>
            {next.waiting ? (
              <span className="br-next-wait" data-next="waiting">
                {next.label}
              </span>
            ) : (
              <a className="ops-btn ops-btn-primary" href={next.href} data-next="action">
                {next.late ? <span className="late">Late: </span> : null}
                {next.label}
              </a>
            )}
          </div>
        ) : null}
      </div>
    </>
  );
}

export function RecordTabs({ slug, current, counts }: { slug: string; current: BusinessTab; counts?: Partial<Record<BusinessTab, number>> }) {
  return (
    <nav aria-label="Business record">
      <ul className="br-tabs">
        {BUSINESS_TABS.map((t) => (
          <li key={t.id}>
            <a href={recordHref(slug, t.id)} aria-current={t.id === current ? "page" : undefined}>
              {t.label}
              {counts?.[t.id] ? <span className="ops-count">{counts[t.id]}</span> : null}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** The four questions the issue asks one record to answer, in the status model's words. */
export function RecordAnswers({ model, publicUrl, domain, next }: { model: StatusModel | null; publicUrl: string | null; domain: DomainStatus | null; next: NextAction | null }) {
  if (model === null) {
    return (
      <p className="ops-err" data-status="unread">
        The status could not be read: the publish record or the plan read failed. Nothing here should be read as current.
      </p>
    );
  }
  const siteNote = [SITE_VISIBILITY_NOTE[model.site.visibility], model.site.cause].filter((n): n is string => n !== null).join("; ");
  return (
    <dl className="br-answers" aria-label="Where this business stands">
      <div>
        <dt>What is public</dt>
        <dd data-site={model.site.visibility}>
          {siteLabel(model.site)}
          <span className="br-note">{publicUrl ? publicUrl.replace(/^https:\/\//, "") : "no public address"}{siteNote ? `; ${siteNote}` : ""}</span>
        </dd>
      </div>
      <div>
        <dt>What the business approved</dt>
        <dd>
          {factsLabel(model.approval.facts)}
          <span className="br-note">{pagesLabel(model.approval.pages)}</span>
        </dd>
      </div>
      <div>
        <dt>What is paid</dt>
        <dd data-billing={model.billing.status}>
          {billingLabel(model.billing)}
          <span className="br-note">
            {model.billing.mode === "live" ? "live money" : model.billing.test ? "test money, not revenue" : "no money taken"}
            {domain?.kind === "set" ? `; own domain ${domain.domain} (${domain.status})` : ""}
          </span>
        </dd>
      </div>
      <div>
        <dt>Stage and next safe action</dt>
        <dd data-stage={model.stage}>
          {stageLabel(model.stage)}
          <span className="br-note">{next ? next.label : "nothing due"}</span>
        </dd>
      </div>
    </dl>
  );
}

export function RequestsPanel({
  linked,
  suggested,
  businesses,
  changeRequests,
  slug,
}: {
  linked: readonly InboxRow[];
  suggested: readonly InboxRow[];
  businesses: readonly BusinessIndexEntry[];
  changeRequests: ReadonlyArray<{ readonly id: string; readonly summary: string; readonly status: string }> | null;
  slug: string;
}) {
  return (
    <section className="br-panel" aria-label="Requests">
      <style>{INBOX_CSS}</style>
      <h2 className="np-h3">Requests linked to this business</h2>
      {linked.length === 0 ? (
        <p className="ops-empty">No request is linked to this business yet. Link one from the Requests inbox.</p>
      ) : (
        <ol className="rq-list">
          {linked.map((row) => (
            <RequestItem key={row.request.key} row={row} write={null} businesses={businesses} showActions={false} />
          ))}
        </ol>
      )}
      {suggested.length > 0 ? (
        <>
          <h2 className="np-h3">Open requests that may be this business</h2>
          <p className="ops-note">They match on name, phone or domain and are not linked yet. Link them from the inbox.</p>
          <ul className="ops-list">
            {suggested.map((row) => (
              <li key={row.request.key}>
                <a href={`/ops/requests?filter=all#req-${row.request.kind}-${row.request.id}`}>{row.request.businessName || row.request.key}</a>,{" "}
                {row.request.kind === "start" ? "start request" : "interest submission"}
                {row.request.receivedAt ? `, ${STAMP.format(new Date(row.request.receivedAt))} ET` : ""}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2 className="np-h3">The owner&apos;s open change requests</h2>
      {changeRequests === null ? (
        <p className="ops-err">The change requests could not be read.</p>
      ) : changeRequests.length === 0 ? (
        <p className="ops-empty">No open change request.</p>
      ) : (
        <ul className="ops-list">
          {changeRequests.map((c) => (
            <li key={c.id}>
              {c.summary} ({c.status.replace(/_/g, " ")}). <a href={`${recordHref(slug, "facts")}&cr=${encodeURIComponent(c.id)}#facts`}>Answer it with a fact edit</a> or{" "}
              <a href="/ops/work">open the work queue</a>.
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function ActivityPanel({ entries, unread }: { entries: readonly ActivityEntry[]; unread: readonly string[] }) {
  return (
    <section className="br-panel" aria-label="Activity">
      <h2 className="np-h3">Activity</h2>
      <p className="ops-note">Newest first, from the logs the console already keeps. Nothing here changes a record.</p>
      {unread.length > 0 ? (
        <p className="ops-err" role="status">
          Not read here: {unread.join(", ")}. The trail below may be missing those entries.
        </p>
      ) : null}
      {entries.length === 0 ? (
        <p className="ops-empty">No recorded activity for this business yet.</p>
      ) : (
        <ol className="br-trail">
          {entries.map((e, i) => (
            <li key={i}>
              <span className="br-when">{STAMP.format(new Date(e.at))} ET</span>
              <span className="ops-badge">{e.source}</span>
              <span className="br-what">
                {e.what}
                {e.by ? `, by ${e.by}` : ""}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

