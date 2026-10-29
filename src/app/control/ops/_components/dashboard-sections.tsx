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
 * that needs an operator to act names what acts on it as text; a link is a
 * plain GET, to a read-only view or to a confirm page whose own form posts
 * (the G2 re-send). A group's `problem` (a failed check, an alert that cannot
 * send) renders as an alert beside it, never hidden behind a zero (O5).
 */

export const DASHBOARD_CSS = `
.ops-kpi dd{display:flex;flex-direction:column}
.ops-kpi .ops-na{font-size:20px;color:var(--np-ink-muted)}
.ops-attn-head{display:flex;align-items:baseline;gap:10px;margin:28px 0 8px}
.ops-attn-head h2{margin:0}
.ops-attn-count{font-weight:800;font-variant-numeric:tabular-nums}
.ops-attn-count.zero{color:var(--np-ink-muted)}
.ops-attn-count.hot{color:var(--np-danger)}
.ops-attn-problem{margin:0 0 10px;padding:10px 12px;border-left:4px solid var(--np-danger);font-weight:700;line-height:1.45}
.ops-open-for{display:block;margin-top:2px;font-size:12px;font-weight:700;color:var(--np-ink);white-space:nowrap}
.ops-cli,.ops-table td.ops-cli{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;color:var(--np-ink-muted);white-space:normal;word-break:break-word;min-width:24ch}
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
      <SiteStatusTiles view={view} />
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

/**
 * Published / live, taken offline, and domains (issue #97). Each count links
 * to the prospect list filtered to it. A view without `siteStatus` (a
 * hand-built one) renders the tiles as not read rather than as zeros.
 */
function SiteStatusTiles({ view }: { view: DashboardView }) {
  const s = view.siteStatus;
  const notRead = <span className="ops-na">not read</span>;
  const unreadNote = s && s.unread > 0 ? `; ${s.unread} could not be read` : "";
  return (
    <>
      <Kpi
        label="Published / live"
        value={s ? s.live : notRead}
        sub={
          <>
            {s ? `${s.preview} still in preview${unreadNote}. ` : null}
            <a href="/ops/prospects?status=live">List live sites</a>
          </>
        }
      />
      <Kpi
        label="Taken offline"
        value={s ? s.offline : notRead}
        sub={
          <>
            {"Paused, canceled, closed, or a publish that did not finish. "}
            <a href="/ops/prospects?status=offline">List offline sites</a>
          </>
        }
      />
      <Kpi
        label="Owner domains"
        value={!s || s.domainsUnread ? notRead : s.domains === null ? <span className="ops-na">not modeled here</span> : s.domains.total}
        sub={
          <>
            {s?.domains ? `${s.domains.verified} verified. ` : s?.domainsUnread ? "The domain read failed. " : "Domains need the postgres backend. "}
            <a href="/ops/domains">Open domains</a>
          </>
        }
      />
    </>
  );
}

function Problem({ group }: { group: AttentionGroup }) {
  return group.problem ? (
    <p className="ops-attn-problem" role="alert">
      {group.problem}
    </p>
  ) : null;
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
        <Problem group={group} />
        {group.problem ? null : <p className="ops-empty">Nothing waiting.</p>}
      </>
    );
  }
  return (
    <>
      <h3 className="np-h3" style={{ fontSize: 15, margin: "18px 0 8px" }}>
        {title} <span className="ops-attn-count hot">({group.rows.length})</span>
      </h3>
      <Problem group={group} />
      <TableRegion id={id} note={note}>
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Detail</th>
              <th scope="col">When</th>
              <th scope="col">Look</th>
              <th scope="col">Act</th>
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
      <td className="ops-num">
        {row.at ? row.at.slice(0, 10) : <span className="ops-none">n/a</span>}
        {row.openFor ? <span className="ops-open-for">{row.openFor}</span> : null}
      </td>
      <td>{row.href ? <a href={row.href}>{row.hrefLabel ?? "open"}</a> : <span className="ops-none">none</span>}</td>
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
        Each row names where to look and what acts on it. Links open a view or a confirm page; nothing here changes
        anything by itself. The 36-hour unnotified rows are INV-2 obligations; a check every 6 hours also emails them
        to OPS_ALERT_TO (B3), and they are listed here whether or not that email went.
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
        id="attn-lifecycle"
        title="Plan notices owed (pause, cancel)"
        group={needsAttention.lifecycle}
        note="A pause or cancel landed and its customer notice did not send, or is held until an invoice void is confirmed (L5, L6). Not modeled without the ops_audit ledger (files mode)."
      />
      <AttentionTable
        id="attn-rebuilt"
        title="Rebuild notices owed"
        group={needsAttention.rebuiltNotices}
        note="A regenerate replaced a claimed customer's live site and the site_rebuilt email did not send (G2). Re-send opens a plain confirm; it never regenerates. Not modeled without the ops_audit ledger (files mode)."
      />
      <AttentionTable
        id="attn-owner-ledger"
        title="Owner photo changes with no action_log row"
        group={needsAttention.ownerLedger}
        note="The live version put an owner photo up or took one down, and the ledger write after the swap failed, so no action_log row names it (CF2, INV-1). The owner has not been emailed and the 36-hour alert cannot see it. Re-running the photos promote for the slug writes the rows, then sends the email; the next regenerate refuses until then."
      />
      <AttentionTable
        id="attn-stock-takedown"
        title="Stock takedowns not finished"
        group={needsAttention.stockTakedown}
        note="A withdrawn stock photo whose site was not rebuilt without it (the frame no longer loads), or whose customer email did not send (INV-29 P3, SR6). Do what each row says first: a refused site needs a regenerate or the photo promote before the re-run can rebuild it. The re-run then rebuilds and retries the email; it never puts another photo in. An email marked position_refilled or no_position has no send path yet. Not modeled without the ops_audit ledger (files mode)."
      />
      {needsAttention.factCorrections ? (
        <AttentionTable
          id="attn-fact-reports"
          title="Owner fact reports"
          group={needsAttention.factCorrections}
          note="An owner said a fact on their site is wrong (L10-kk2). That tenant cannot pick a plan until the report is resolved. The note is the owner's own words, for you only; it never goes on a site. Correct the record and regenerate if it is right, then resolve with npm run facts:corrections, naming yourself. Either outcome asks the owner to confirm the facts again. Each row says how long the report has held checkout. Not modeled where the backend cannot read the fact tables."
        />
      ) : null}
      {needsAttention.noPhone ? (
        <AttentionTable
          id="attn-no-phone"
          title="No phone on file"
          group={needsAttention.noPhone}
          note="Launch is call-only (issue #54), so the phone is the only way a customer reaches the owner. Each tenant here has no valid US phone in its confirmed facts, and claim, checkout and publish all refuse it until one is added. Add the number the owner gives you, have it confirmed, then regenerate."
          />
        ) : null}
      {needsAttention.changeRequestsDue ? (
        <AttentionTable
          id="attn-change-requests"
          title="Change requests due or late"
          group={needsAttention.changeRequestsDue}
          note="Open owner change requests one business day or less from due, or past it. Growth is due in 3 business days, Command in 2, Foundation in 5, skipping Saturday and Sunday. The full queue is at /ops/change-requests."
        />
      ) : null}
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
