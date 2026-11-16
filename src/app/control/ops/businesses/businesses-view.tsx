import type { ReactNode } from "react";
import {
  BILLING_LABEL,
  BILLING_STATUSES,
  billingLabel,
  CUSTOMER_STAGES,
  SITE_VISIBILITIES,
  SITE_VISIBILITY_LABEL,
  SITE_VISIBILITY_NOTE,
  stageLabel,
} from "@/app/_lib/status/model";
import {
  anyFilter,
  filterHref,
  nextActionOf,
  recordHref,
  searchTextOf,
  updatedOf,
  type BusinessFilters,
  type BusinessListRow,
} from "@/app/_lib/ops/business-list";
import { EmptyState } from "@/app/control/ops/_components/page-head";
import { BusinessSearch } from "./business-search";

/**
 * The Businesses list (issue #170), pure so a test and the screenshot run
 * render it as the page does. At 1100 and up each business is one row under
 * six column headings; under that it is a card, the name and the next action
 * on top, so the main action is reached with no sideways scroll at 390 (the
 * #203 follow-up: the old fifteen-column table scrolled inside its box). The
 * slug, channel, cost, timing and QA figures are in the detail view only.
 */

export const BUSINESSES_CSS = `
.bz-filters{display:grid;gap:8px;margin:0 0 14px}
.bz-group{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin:0;padding:0;list-style:none}
.bz-group-label{font-size:12px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted);min-width:64px}
.bz-group a{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:0 10px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font-size:13px;font-weight:700;text-decoration:none}
.bz-group a[aria-current="true"]{background:var(--np-ink);color:var(--np-surface);border-color:var(--np-ink)}
.bz-group .ops-count{font-variant-numeric:tabular-nums;font-weight:600}
.bz-search{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin:0 0 14px}
.bz-search label{font-weight:700;font-size:13px}
.bz-search input{min-height:40px;min-width:0;flex:1 1 240px;max-width:420px;padding:0 10px;border:1px solid var(--np-edge);border-radius:var(--np-radius-s);
  background:var(--np-surface);font:inherit;color:var(--np-ink)}
.bz-cols,.bz-row{display:grid;grid-template-columns:minmax(0,1.6fr) 150px minmax(0,1.3fr) 130px minmax(0,1.4fr) 110px;gap:8px 14px;align-items:start}
.bz-cols{padding:10px 14px;border:1px solid var(--np-line);border-bottom:0;background:var(--np-surface-alt);border-radius:var(--np-radius-m) var(--np-radius-m) 0 0;
  font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.bz-list{margin:0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:0 0 var(--np-radius-m) var(--np-radius-m);background:var(--np-surface)}
.bz-list>li{padding:12px 14px;border-bottom:1px solid var(--np-line)}
.bz-list>li:last-child{border-bottom:none}
.bz-list>li.late{box-shadow:inset 4px 0 0 var(--np-danger)}
.bz-row{margin:0;font-size:13px;line-height:1.45}
.bz-row>div{min-width:0}
.bz-row dt{display:none}
.bz-row dd{margin:0;overflow-wrap:anywhere}
.bz-name{font-size:15px;font-weight:800}
.bz-name a{text-decoration:none}
.bz-name a:hover{text-decoration:underline}
.bz-sub{display:block;font-size:12px;color:var(--np-ink-muted);font-weight:600}
.bz-next .ops-btn{white-space:normal;text-align:left;justify-content:flex-start;min-height:34px;height:auto;padding:6px 12px}
.bz-next .bz-wait{display:inline-block;padding:6px 0;font-weight:700;color:var(--np-ink-muted)}
.bz-next .late{color:var(--np-danger);font-weight:800}
@media (max-width:1099px){
  .bz-cols{display:none}
  .bz-list{border-radius:var(--np-radius-m)}
  .bz-row{grid-template-columns:repeat(2,minmax(0,1fr))}
  .bz-row .bz-who{grid-column:1/-1}
  .bz-row .bz-next{grid-column:1/-1;order:-1;grid-row:2}
  .bz-row dt{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted)}
  .bz-row .bz-next dt{display:none}
}
`;

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Detroit" });

function Chip({ href, current, children }: { href: string; current: boolean; children: ReactNode }) {
  return (
    <li>
      <a href={href} aria-current={current ? "true" : undefined}>
        {children}
      </a>
    </li>
  );
}

export function BusinessFilterBar({ filters, rows }: { filters: BusinessFilters; rows: readonly BusinessListRow[] }) {
  const count = (pred: (r: BusinessListRow) => boolean) => rows.filter(pred).length;
  const stages = CUSTOMER_STAGES.filter((s) => count((r) => r.stage === s) > 0 || filters.stage === s);
  const sites = SITE_VISIBILITIES.filter((s) => count((r) => r.site?.publish.bucket === s) > 0 || filters.site === s);
  const billing = BILLING_STATUSES.filter((s) => count((r) => r.site?.plan.status === s) > 0 || filters.billing === s);
  const due = count((r) => r.tasks.length > 0);
  return (
    <nav aria-label="Filter businesses" className="bz-filters">
      <ul className="bz-group">
        <li className="bz-group-label">Stage</li>
        <Chip href={filterHref(filters, { stage: null })} current={filters.stage === null}>
          Any
        </Chip>
        {stages.map((s) => (
          <Chip key={s} href={filterHref(filters, { stage: s })} current={filters.stage === s}>
            {stageLabel(s)} <span className="ops-count">{count((r) => r.stage === s)}</span>
          </Chip>
        ))}
      </ul>
      <ul className="bz-group">
        <li className="bz-group-label">Site</li>
        <Chip href={filterHref(filters, { site: null })} current={filters.site === null}>
          Any
        </Chip>
        {sites.map((s) => (
          <Chip key={s} href={filterHref(filters, { site: s })} current={filters.site === s}>
            {SITE_VISIBILITY_LABEL[s]} <span className="ops-count">{count((r) => r.site?.publish.bucket === s)}</span>
          </Chip>
        ))}
      </ul>
      <ul className="bz-group">
        <li className="bz-group-label">Billing</li>
        <Chip href={filterHref(filters, { billing: null })} current={filters.billing === null}>
          Any
        </Chip>
        {billing.map((s) => (
          <Chip key={s} href={filterHref(filters, { billing: s })} current={filters.billing === s}>
            {BILLING_LABEL[s]} <span className="ops-count">{count((r) => r.site?.plan.status === s)}</span>
          </Chip>
        ))}
      </ul>
      <ul className="bz-group">
        <li className="bz-group-label">Tasks</li>
        <Chip href={filterHref(filters, { due: null })} current={!filters.due}>
          Any
        </Chip>
        <Chip href={filterHref(filters, { due: "1" })} current={filters.due}>
          Tasks due <span className="ops-count">{due}</span>
        </Chip>
        <li style={{ marginLeft: "auto" }}>
          <a href={filterHref(filters, { view: filters.detail ? null : "detail" })}>{filters.detail ? "Show the cards" : "Show technical detail"}</a>
        </li>
      </ul>
    </nav>
  );
}

function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function BusinessesList({ rows, filters, listId = "businesses" }: { rows: readonly BusinessListRow[]; filters: BusinessFilters; listId?: string }) {
  if (rows.length === 0) {
    return anyFilter(filters) ? (
      <EmptyState title="No business matches these filters." next="Clear a filter above, or show every business." href="/ops/businesses" label="Show every business" />
    ) : (
      <EmptyState
        title="No businesses yet."
        next="A business record is made from a request in the Requests inbox (Create business record), or with the CLI import."
        href="/ops/requests"
        label="Open Requests"
      />
    );
  }
  return (
    <>
      <BusinessSearch listId={listId} total={rows.length} />
      <div className="bz-cols" aria-hidden="true">
        <span>Business</span>
        <span>Customer stage</span>
        <span>Site visibility</span>
        <span>Plan</span>
        <span>Next action</span>
        <span>Updated</span>
      </div>
      <ul className="bz-list" id={listId} aria-label="Businesses">
        {rows.map((row) => (
          <BusinessItem key={row.prospect.slug} row={row} />
        ))}
      </ul>
    </>
  );
}

function BusinessItem({ row }: { row: BusinessListRow }) {
  const p = row.prospect;
  const next = nextActionOf(row);
  const updated = updatedOf(row);
  const site = row.site;
  return (
    <li data-search={searchTextOf(row)} className={next.late ? "late" : undefined}>
      <dl className="bz-row">
        <Cell label="Business" className="bz-who">
          <span className="bz-name">
            <a href={recordHref(p.slug)}>{p.businessName ?? (p.record === "crawl_only" ? "Name not known yet (crawl only)" : "Unreadable record")}</a>
          </span>
          {p.city ? <span className="bz-sub">{p.city}</span> : null}
        </Cell>
        <Cell label="Customer stage">{row.stage ? stageLabel(row.stage) : <span className="ops-err">not read</span>}</Cell>
        <Cell label="Site visibility">
          {!site || site.publish.bucket === "unread" ? (
            <span className="ops-err">not read</span>
          ) : (
            <>
              <span className="ops-state">
                <span className={`ops-dot ${site.publish.bucket === "customer_live" ? "ok" : site.publish.bucket === "offline" ? "bad" : ""}`} aria-hidden="true" />
                {SITE_VISIBILITY_LABEL[site.publish.bucket]}
              </span>
              {SITE_VISIBILITY_NOTE[site.publish.bucket] ? <span className="bz-sub">{SITE_VISIBILITY_NOTE[site.publish.bucket]}</span> : null}
            </>
          )}
        </Cell>
        <Cell label="Plan">
          {!site || site.plan.status === "unread" ? (
            <span className="ops-err">not read</span>
          ) : (
            <>
              {billingLabel({ ...site.plan, status: site.plan.status })}
              {site.plan.mode === "live" ? <span className="bz-sub">live money</span> : null}
            </>
          )}
        </Cell>
        <Cell label="Next action" className="bz-next">
          {next.waiting ? (
            <span className="bz-wait">{next.label}</span>
          ) : (
            <a className="ops-btn ops-btn-s" href={next.href}>
              {next.late ? <span className="late">Late: </span> : null}
              {next.label}
            </a>
          )}
          {row.tasks.length > 1 ? <span className="bz-sub">and {row.tasks.length - 1} more open</span> : null}
        </Cell>
        <Cell label="Updated">{updated ? DAY.format(new Date(updated)) : <span className="ops-none">not dated</span>}</Cell>
      </dl>
    </li>
  );
}
