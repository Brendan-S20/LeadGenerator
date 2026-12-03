import type { ReactNode } from "react";
import type { AttentionGroup, AttentionRow, DashboardView, NeedsAttentionView } from "@/app/_lib/ops/dashboard";
import { FORM_DELIVERY_LABEL, HEALTH_STATUS_LABEL, type HealthRow, type ServiceHealthView } from "@/app/_lib/ops/service-health";
import { SITE_VISIBILITY_LABEL } from "@/app/_lib/status/model";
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
.ops-feed .ops-detail{display:block;color:var(--np-ink-muted);font-size:12px;margin-top:2px}
@media (max-width:640px){.ops-feed li{grid-template-columns:1fr}}
.ops-health{margin:0 0 24px;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-m);overflow:hidden}
.ops-health li{display:grid;grid-template-columns:200px 130px 1fr;gap:12px;padding:12px 14px;border-bottom:1px solid var(--np-line);font-size:13px;line-height:1.5;align-items:start}
.ops-health li:last-child{border-bottom:none}
.ops-health .ops-health-title{font-weight:800}
.ops-health .ops-health-status{display:inline-flex;align-items:center;gap:6px;font-weight:800;white-space:nowrap}
.ops-health .ops-health-status.problem{color:var(--np-danger)}
.ops-health .ops-health-status.dev{color:var(--np-ink-muted)}
.ops-health .ops-health-action{display:block;margin-top:4px;font-weight:700}
.ops-health details{margin-top:6px}
.ops-health summary{cursor:pointer;font-weight:700}
.ops-health table{border-collapse:collapse;width:100%;margin-top:8px;font-size:12px}
.ops-health th,.ops-health td{padding:6px 8px;border-bottom:1px solid var(--np-line);text-align:left;vertical-align:top}
.ops-health td.ops-health-problem{color:var(--np-danger);font-weight:700}
.ops-health-head{display:flex;align-items:baseline;gap:10px;margin:0 0 8px}
.ops-health-head h2{margin:0}
.ops-attn-clear{margin:0 0 10px;padding:12px 14px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:700}
.ops-attn-unmodeled{margin:10px 0 0;font-size:12px;color:var(--np-ink-muted);max-width:90ch}
@media (max-width:640px){.ops-health li{grid-template-columns:1fr}}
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
 * The site dimension of the status model (issue #168): outreach sites and
 * customer-approved live sites are counted apart, never under one "live"
 * label, then taken offline and domains (issue #97). Each count links to the
 * prospect list filtered to it. A view without `siteStatus` (a hand-built
 * one) renders the tiles as not read rather than as zeros.
 */
function SiteStatusTiles({ view }: { view: DashboardView }) {
  const s = view.siteStatus;
  const notRead = <span className="ops-na">not read</span>;
  const unreadNote = s && s.unread > 0 ? ` ${s.unread} could not be read.` : "";
  return (
    <>
      <Kpi
        label={`${SITE_VISIBILITY_LABEL.outreach}s`}
        value={s ? s.outreach : notRead}
        sub={
          <>
            {"Public and unpaid, with the unreviewed notice; the business has not reviewed it. "}
            <a href="/ops/businesses?status=outreach">List outreach sites</a>
          </>
        }
      />
      <Kpi
        label={`${SITE_VISIBILITY_LABEL.customer_live}s`}
        value={s ? s.customerLive : notRead}
        sub={
          <>
            {`A paid plan serves each one. ${s ? `${s.privateDraft} private drafts.` : ""}${unreadNote} `}
            <a href="/ops/businesses?status=customer_live">List customer sites</a>
          </>
        }
      />
      <Kpi
        label="Taken offline"
        value={s ? s.offline : notRead}
        sub={
          <>
            {"Paused, canceled, closed, or a publish that did not finish. "}
            <a href="/ops/businesses?status=offline">List offline sites</a>
          </>
        }
      />
      <Kpi
        label="Owner domains"
        value={!s || s.domainsUnread ? notRead : s.domains === null ? <span className="ops-na">not modeled here</span> : s.domains.total}
        sub={
          <>
            {s?.domains ? `${s.domains.verified} verified. ` : s?.domainsUnread ? "The domain read failed. " : "Domains need the postgres backend. "}
            <a href="/ops/businesses/domains">Open domains</a>
          </>
        }
      />
    </>
  );
}

/**
 * Service health (issue #168, item 4): three rows at the top of the overview,
 * each with a plain status and what to do. A problem is a problem here, not
 * a zero in a queue below. Pure; the page reads the environment once.
 */
export function ServiceHealth({ view }: { view: ServiceHealthView }) {
  return (
    <section aria-labelledby="ops-health-h">
      <div className="ops-health-head">
        <h2 className="np-h3" id="ops-health-h">
          Service health
        </h2>
        <span className={`ops-attn-count ${view.problems === 0 ? "zero" : "hot"}`}>
          {view.problems === 0 ? "no problems" : `${view.problems} problem${view.problems === 1 ? "" : "s"}`}
        </span>
      </div>
      <ul className="ops-health">
        {view.rows.map((row) => (
          <HealthRowView key={row.id} row={row} />
        ))}
      </ul>
    </section>
  );
}

function HealthRowView({ row }: { row: HealthRow }) {
  return (
    <li>
      <span className="ops-health-title">{row.title}</span>
      <span className={`ops-health-status ${row.status}`} role={row.status === "problem" ? "alert" : undefined}>
        <span className={`ops-dot ${row.status === "ok" ? "ok" : row.status === "problem" ? "bad" : ""}`} aria-hidden="true" />
        {HEALTH_STATUS_LABEL[row.status]}
      </span>
      <span>
        {row.summary}
        {row.action ? <span className="ops-health-action">What to do: {row.action}</span> : null}
        {row.forms ? (
          <details>
            <summary>Every form a visitor can see ({row.forms.length})</summary>
            <table>
              <thead>
                <tr>
                  <th scope="col">Form</th>
                  <th scope="col">Where</th>
                  <th scope="col">Now</th>
                  <th scope="col">What it does</th>
                </tr>
              </thead>
              <tbody>
                {row.forms.map((f) => (
                  <tr key={f.name}>
                    <td>{f.name}</td>
                    <td>{f.where}</td>
                    <td className={f.delivery === "problem" ? "ops-health-problem" : undefined}>{FORM_DELIVERY_LABEL[f.delivery]}</td>
                    <td>{f.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}
      </span>
    </li>
  );
}

function Problem({ group }: { group: AttentionGroup }) {
  return group.problem ? (
    <p className="ops-attn-problem" role="alert">
      {group.problem}
    </p>
  ) : null;
}

/**
 * One category. An empty category renders nothing (issue #168, item 6):
 * the section's own "all clear" line and the not-modeled note cover it. A
 * category with no rows but a problem (a failed read, an alert that cannot
 * send) still renders, as the problem: a gap is never hidden behind a zero.
 */
function AttentionTable({ id, title, group, note }: { id: string; title: string; group: AttentionGroup; note: string }) {
  if (!group.modeled) return null;
  if (group.rows.length === 0) {
    if (!group.problem) return null;
    return (
      <>
        <h3 className="np-h3" style={{ fontSize: 15, margin: "18px 0 8px" }}>
          {title} <span className="ops-attn-count hot">(problem)</span>
        </h3>
        <Problem group={group} />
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

/** The categories, in the order they render, with the note each shows when it is not modeled in this backend. */
const ATTENTION_CATEGORIES: ReadonlyArray<{ key: keyof Omit<NeedsAttentionView, "total">; title: string; unmodeled: string }> = [
  { key: "stockPending", title: "Stock photos pending review", unmodeled: "stock photos (no stock library in files mode)" },
  { key: "ownerPending", title: "Owner photos pending review", unmodeled: "owner photos (no owner store)" },
  { key: "qaFailed", title: "Generations in qa_failed", unmodeled: "generations" },
  { key: "lifecycle", title: "Plan notices owed (pause, cancel)", unmodeled: "plan notices owed (no ops_audit ledger)" },
  { key: "rebuiltNotices", title: "Rebuild notices owed", unmodeled: "rebuild notices owed (no ops_audit ledger)" },
  { key: "ownerLedger", title: "Owner photo changes with no action_log row", unmodeled: "owner photo ledger" },
  { key: "stockTakedown", title: "Stock takedowns not finished", unmodeled: "stock takedowns (no ops_audit ledger)" },
  { key: "factCorrections", title: "Owner fact reports", unmodeled: "owner fact reports (no fact tables)" },
  { key: "noPhone", title: "No phone on file", unmodeled: "phone on file" },
  { key: "factsChanged", title: "Facts changed, rebuild", unmodeled: "facts changed since the live build" },
  { key: "changeRequestsDue", title: "Change requests due or late", unmodeled: "change requests" },
  { key: "takedownsOverdue", title: "Take-down requests past 1 business day", unmodeled: "take-down requests" },
  { key: "unnotified", title: "Action log unnotified past 36 hours", unmodeled: "the 36-hour check" },
];

/** Categories that show nothing (no rows, no problem) and are modeled; categories the backend cannot model. */
export function attentionSummary(view: NeedsAttentionView): { readonly problems: number; readonly unmodeled: readonly string[] } {
  let problems = 0;
  const unmodeled: string[] = [];
  for (const c of ATTENTION_CATEGORIES) {
    const group = view[c.key];
    if (!group) continue;
    if (!group.modeled) unmodeled.push(c.unmodeled);
    else if (group.problem) problems += 1;
  }
  return { problems, unmodeled };
}

export function NeedsAttention({ view }: { view: DashboardView }) {
  const { needsAttention } = view;
  const { problems, unmodeled } = attentionSummary(needsAttention);
  const clear = needsAttention.total === 0 && problems === 0;
  return (
    <section>
      <div className="ops-attn-head">
        <h2 className="np-h3">Needs attention</h2>
        <span className={`ops-attn-count ${clear ? "zero" : "hot"}`}>
          {needsAttention.total} open{problems > 0 ? `, ${problems} problem${problems === 1 ? "" : "s"}` : ""}
        </span>
      </div>
      <p className="ops-note">
        Only categories with something in them are listed. Each row names where to look and what acts on it. Links open
        a view or a confirm page; nothing here changes anything by itself. The 36-hour unnotified rows are INV-2
        obligations; a check every 6 hours also emails them to OPS_ALERT_TO (B3), and they are listed here whether or not
        that email went.
      </p>
      {clear ? <p className="ops-attn-clear">All clear. Nothing needs attention.</p> : null}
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
      {needsAttention.factsChanged ? (
        <AttentionTable
          id="attn-facts-changed"
          title="Facts changed, rebuild"
          group={needsAttention.factsChanged}
          note="The facts on record changed after the live version was built, most often because an owner saved their street address on /account (issue #239). The live site and its publish block still show the old facts. Regenerate from the business page; the row clears once the live version is built from the current facts."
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
      {needsAttention.takedownsOverdue ? (
        <AttentionTable
          id="attn-takedowns"
          title="Take-down requests past 1 business day"
          group={needsAttention.takedownsOverdue}
          note="A business asked us to take its site down and the request is still open past the 1 business day the prospect notice promises (issue #41). The site went noindex the moment the request was logged; removal is Take offline on the prospect page, with the business's request as the reason. The full queue is at /ops/takedowns."
        />
      ) : null}
      <AttentionTable
        id="attn-inv2"
        title="Action log unnotified past 36 hours"
        group={needsAttention.unnotified}
        note="INV-2: an operator must be reached about a site_photos action within 36 hours of it being performed."
      />
      {unmodeled.length > 0 ? (
        <p className="ops-attn-unmodeled">Not modeled in this backend, so not counted: {unmodeled.join("; ")}.</p>
      ) : null}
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
