import type { ReactNode } from "react";
import type { AttentionGroup, AttentionRow, DashboardView } from "@/app/_lib/ops/dashboard";
import { TableRegion } from "./table-region";

/**
 * The rebuilt Overview's three read-only sections: KPI tiles, the
 * needs-attention queue, and the recent-activity feed. Synchronous and pure on
 * purpose, the way `prospects/[slug]/sections.tsx` is: the page does every read
 * before rendering, these only lay out a `DashboardView`, and a test (and the
 * screenshot script) can render them with `renderToStaticMarkup`.
 *
 * Nothing here renders a form, a button or an action (INV-28 clause 5). A row
 * that needs an operator to act names the CLI verb as text; a link is a plain
 * GET to a read-only view.
 */

export const DASHBOARD_CSS = `
.ops-kpi dd{display:flex;flex-direction:column}
.ops-kpi .ops-na{font-size:20px;color:var(--np-ink-muted)}
.ops-attn-head{display:flex;align-items:baseline;gap:10px;margin:28px 0 8px}
.ops-attn-head h2{margin:0}
.ops-attn-count{font-weight:800;font-variant-numeric:tabular-nums}
.ops-attn-count.zero{color:var(--np-ink-muted)}
.ops-attn-count.hot{color:var(--np-danger)}
.ops-cli{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--np-ink-muted);white-space:normal;word-break:break-word}
.ops-feed{margin:0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow:hidden}
.ops-feed li{display:grid;grid-template-columns:150px 90px 1fr;gap:12px;padding:10px 14px;border-bottom:1px solid var(--np-line);font-size:13px;align-items:baseline}
.ops-feed li:last-child{border-bottom:none}
.ops-feed .ops-when{font-variant-numeric:tabular-nums;color:var(--np-ink-muted);font-size:12px}
.ops-feed .ops-kind{font-size:11px;font-weight:700;letter-spacing:.05em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-feed .ops-detail{color:var(--np-ink-muted);font-size:12px;margin-top:2px}
@media (max-width:640px){.ops-feed li{grid-template-columns:1fr}}
`;

function money(usd: number): string {
  return `$${usd.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

function Kpi({ label, value, sub }: { label: string; value: ReactNode; sub: ReactNode }) {
  return (
    <div className="ops-card ops-kpi">
      <dt>{label}</dt>
      <dd>
        {value}
        <span className="ops-sub">{sub}</span>
      </dd>
    </div>
  );
}

export function KpiTiles({ view }: { view: DashboardView }) {
  const { overview, revenue, outbound } = view;
  const photosModeled = view.stockPending !== null || view.ownerPending !== null;
  const photosTotal = (view.stockPending ?? 0) + (view.ownerPending ?? 0);

  return (
    <dl className="ops-cards">
      <Kpi label="Prospects" value={overview.prospects} sub={`${overview.generationByState.none} with no site yet`} />
      <Kpi
        label="Previews generated"
        value={overview.generatedSites}
        sub={`${overview.generationByState.failed} failed, ${overview.generationByState.generating} in progress`}
      />
      <Kpi
        label="Active subscriptions"
        value={view.activeSubscriptions}
        sub={`${overview.subscriptions} total, ${overview.subscriptionsMarkedTest} marked TEST`}
      />
      <Kpi
        label="Revenue"
        value={<span className="ops-na">not yet modeled</span>}
        sub={`all billing is TEST money; ${money(revenue.committedMonthlyTestUsd)}/mo committed across ${revenue.activeCount} active`}
      />
      <Kpi
        label="Outbound sent"
        value={outbound.sentTest}
        sub={`test only (no real sender); ${outbound.suppressed} suppressed`}
      />
      <Kpi
        label="Photos pending review"
        value={photosModeled ? photosTotal : <span className="ops-na">not modeled here</span>}
        sub={
          <>
            {view.stockPending === null ? "stock: n/a" : `${view.stockPending} stock`}
            {", "}
            {view.ownerPending === null ? "owner: n/a" : `${view.ownerPending} owner`}
          </>
        }
      />
    </dl>
  );
}

function AttentionTable({ id, title, group, note }: { id: string; title: string; group: AttentionGroup; note: string }) {
  if (!group.modeled) {
    return (
      <>
        <h3 className="np-h3" style={{ fontSize: 15, margin: "18px 0 8px" }}>
          {title}
        </h3>
        <p className="ops-empty">{note}</p>
      </>
    );
  }
  if (group.rows.length === 0) {
    return (
      <>
        <h3 className="np-h3" style={{ fontSize: 15, margin: "18px 0 8px" }}>
          {title} <span className="ops-none">(0)</span>
        </h3>
        <p className="ops-empty">Nothing waiting.</p>
      </>
    );
  }
  return (
    <>
      <h3 className="np-h3" style={{ fontSize: 15, margin: "18px 0 8px" }}>
        {title} <span className="ops-attn-count hot">({group.rows.length})</span>
      </h3>
      <TableRegion id={id} note={note}>
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Detail</th>
              <th scope="col">When</th>
              <th scope="col">Look</th>
              <th scope="col">Act (CLI)</th>
            </tr>
          </thead>
          <tbody>
            {group.rows.map((row, i) => (
              <AttentionTr key={`${id}-${i}`} row={row} />
            ))}
          </tbody>
        </table>
      </TableRegion>
    </>
  );
}

function AttentionTr({ row }: { row: AttentionRow }) {
  return (
    <tr>
      <td className="ops-wrap">{row.primary}</td>
      <td className="ops-wrap">{row.secondary}</td>
      <td className="ops-num">{row.at ? row.at.slice(0, 10) : <span className="ops-none">n/a</span>}</td>
      <td>{row.href ? <a href={row.href}>open</a> : <span className="ops-none">none</span>}</td>
      <td className="ops-cli">{row.cli}</td>
    </tr>
  );
}

export function NeedsAttention({ view }: { view: DashboardView }) {
  const { needsAttention } = view;
  return (
    <section>
      <div className="ops-attn-head">
        <h2 className="np-h3">Needs attention</h2>
        <span className={`ops-attn-count ${needsAttention.total === 0 ? "zero" : "hot"}`}>{needsAttention.total} open</span>
      </div>
      <p className="ops-note">
        Read only. Each row names where to look and the CLI verb to act; write controls arrive in a later slice
        (ADR-0022). The 36-hour unnotified rows are INV-2 obligations, surfaced for B3 whose alert delivery is a later
        task.
      </p>
      <AttentionTable
        id="attn-stock"
        title="Stock photos pending review"
        group={needsAttention.stockPending}
        note="Library rows awaiting an operator's approval. No stock library in files mode."
      />
      <AttentionTable
        id="attn-owner"
        title="Owner photos pending review"
        group={needsAttention.ownerPending}
        note="Uploaded owner photos awaiting review. Not wired in files mode without the owner store."
      />
      <AttentionTable
        id="attn-qa"
        title="Generations in qa_failed"
        group={needsAttention.qaFailed}
        note="A generation whose QA gate (or another fault) failed. The served site, if any, is untouched."
      />
      <AttentionTable
        id="attn-inv2"
        title="Action log unnotified past 36 hours"
        group={needsAttention.unnotified}
        note="INV-2: an operator must be reached about a site_photos action within 36 hours of it being performed."
      />
    </section>
  );
}

const KIND_LABEL: Record<string, string> = {
  generation: "generated",
  generation_failed: "failed",
  owner_action: "photos",
  email: "email",
};

export function ActivityFeed({ view }: { view: DashboardView }) {
  return (
    <section>
      <h2 className="np-h3" style={{ margin: "28px 0 8px" }}>
        Recent activity
      </h2>
      <p className="ops-note">
        Newest first, across generations, owner-photo actions and transactional email. Credential-bearing links in email
        are redacted to their origin (INV-14 B2); this feed never re-serves a live link.
      </p>
      {view.activity.length === 0 ? (
        <p className="ops-empty">Nothing has happened yet.</p>
      ) : (
        <ul className="ops-feed">
          {view.activity.map((item, i) => (
            <li key={`act-${i}`}>
              <span className="ops-when">{item.at.slice(0, 19).replace("T", " ")}</span>
              <span className="ops-kind">{KIND_LABEL[item.kind] ?? item.kind}</span>
              <span>
                {item.summary}
                {item.detail ? <span className="ops-detail">{item.detail}</span> : null}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
