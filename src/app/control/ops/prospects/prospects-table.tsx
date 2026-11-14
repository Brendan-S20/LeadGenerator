import type { PreviewLink, ProspectRow } from "@/app/_lib/ops/prospects";
import { failureCauseLabel } from "@/app/_lib/sites/failure-cause";
import type { DomainStatus, PlanStatus, PublishBucket, PublishStatus, SiteStatus } from "@/app/_lib/ops/site-status";
import { billingLabel, SITE_VISIBILITY_LABEL, SITE_VISIBILITY_NOTE, stageLabel, type CustomerStage } from "@/app/_lib/status/model";

/**
 * The /ops/prospects list, pure so a test and the screenshot script render it
 * the way the page does. The page does every read; this lays rows out.
 *
 * Every status word is the status model's (issue #168): the stage, the site
 * (an outreach site and a customer-approved live site are never one label),
 * and billing with its own Test marker. The status filter is plain GET links
 * (`?status=outreach`), no form and no client JavaScript (INV-28 clause 5).
 */

export const PROSPECTS_CSS = `
.ops-filter{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px;padding:0;list-style:none}
.ops-filter a{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font-size:13px;font-weight:700;text-decoration:none}
.ops-filter a[aria-current="page"]{background:var(--np-ink);color:var(--np-surface);border-color:var(--np-ink)}
.ops-filter .ops-count{font-variant-numeric:tabular-nums;font-weight:600}
.ops-cause{display:block;margin-top:2px;font-size:12px;font-weight:600;color:var(--np-ink-muted);white-space:normal}
.ops-mode{display:inline-block;margin-left:6px;padding:0 5px;border:1px solid var(--np-line);border-radius:4px;font-size:11px;font-weight:700;letter-spacing:.04em}
`;

export type ProspectListRow = ProspectRow & {
  readonly site: SiteStatus | null;
  /** The customer stage from the status model; null when the row's reads failed. */
  readonly stage?: CustomerStage | null;
};

const FILTERS: ReadonlyArray<{ value: PublishBucket | null; label: string }> = [
  { value: null, label: "All" },
  { value: "outreach", label: SITE_VISIBILITY_LABEL.outreach },
  { value: "customer_live", label: "Customer live" },
  { value: "offline", label: SITE_VISIBILITY_LABEL.offline },
  { value: "private_draft", label: SITE_VISIBILITY_LABEL.private_draft },
];

export function StatusFilter({
  current,
  counts,
}: {
  current: PublishBucket | null;
  counts: Readonly<Record<PublishBucket, number>> & { all: number };
}) {
  return (
    <nav aria-label="Filter by site visibility">
      <ul className="ops-filter">
        {FILTERS.map((f) => (
          <li key={f.label}>
            <a href={f.value ? `/ops/businesses?status=${f.value}` : "/ops/businesses"} aria-current={f.value === current ? "page" : undefined}>
              {f.label}
              <span className="ops-count">{f.value ? counts[f.value] : counts.all}</span>
            </a>
          </li>
        ))}
        {counts.unread > 0 ? (
          <li>
            <a href="/ops/businesses?status=unread" aria-current={current === "unread" ? "page" : undefined}>
              Not read
              <span className="ops-count">{counts.unread}</span>
            </a>
          </li>
        ) : null}
      </ul>
    </nav>
  );
}

export function ProspectsTable({ rows }: { rows: readonly ProspectListRow[] }) {
  return (
    <table className="ops-table">
      <thead>
        <tr>
          <th scope="col">Slug</th>
          <th scope="col">Stage</th>
          <th scope="col">Site</th>
          <th scope="col">Billing</th>
          <th scope="col">Owner domain</th>
          <th scope="col">Business</th>
          <th scope="col">City</th>
          <th scope="col">Vertical</th>
          <th scope="col">Generation</th>
          <th scope="col">Channel</th>
          <th scope="col" className="ops-num">
            Cost
          </th>
          <th scope="col" className="ops-num">
            ms
          </th>
          <th scope="col" className="ops-num">
            Pages
          </th>
          <th scope="col">QA</th>
          <th scope="col">Preview</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <Row key={row.slug} row={row} />
        ))}
      </tbody>
    </table>
  );
}

function Row({ row }: { row: ProspectListRow }) {
  return (
    <tr>
      <td className="ops-mono">
        <a href={`/ops/prospects/${encodeURIComponent(row.slug)}`}>{row.slug}</a>
      </td>
      <td>{row.stage ? stageLabel(row.stage) : <span className="ops-none">not read</span>}</td>
      <td>{row.site ? <Publish status={row.site.publish} /> : <span className="ops-none">not read</span>}</td>
      <td>{row.site ? <Plan status={row.site.plan} /> : <span className="ops-none">not read</span>}</td>
      <td className="ops-wrap">{row.site ? <Domain status={row.site.domain} /> : <span className="ops-none">not read</span>}</td>
      <td>{row.businessName ?? <NoName row={row} />}</td>
      <td>{orNone(row.city)}</td>
      <td>{row.vertical ?? <span className="ops-none">not recorded</span>}</td>
      <td>
        <span className="ops-state">
          <span className={`ops-dot ${dotClass(row)}`} aria-hidden="true" />
          {row.generation}
        </span>
        {row.failure ? (
          <div className="ops-err ops-wrap">
            {failureCauseLabel(row.failure.cause)} {row.failure.error}
          </div>
        ) : null}
        {row.error ? <div className="ops-err ops-wrap">{row.error}</div> : null}
      </td>
      <td>{orNone(row.channel)}</td>
      <td className="ops-num">{row.costUsd === null ? dash() : `$${row.costUsd.toFixed(4)}`}</td>
      <td className="ops-num">{row.ms === null ? dash() : row.ms}</td>
      <td className="ops-num">{row.pageCount === null ? dash() : row.pageCount}</td>
      <td>{row.qaPassed === null ? dash() : row.qaPassed ? "pass" : <span className="ops-err">fail</span>}</td>
      <td className="ops-wrap">
        <Preview link={row.previewLink} />
      </td>
    </tr>
  );
}

function Publish({ status }: { status: PublishStatus }) {
  if (status.bucket === "unread") return <span className="ops-err">not read</span>;
  const dot = status.bucket === "customer_live" ? "ok" : status.bucket === "offline" ? "bad" : "";
  const note = [SITE_VISIBILITY_NOTE[status.bucket], status.cause].filter((n): n is string => n !== null).join("; ");
  return (
    <>
      <span className="ops-state">
        <span className={`ops-dot ${dot}`} aria-hidden="true" />
        {SITE_VISIBILITY_LABEL[status.bucket]}
      </span>
      {note ? <span className="ops-cause">{note}</span> : null}
    </>
  );
}

function Domain({ status }: { status: DomainStatus }) {
  switch (status.kind) {
    case "not_modeled":
      return <span className="ops-none">not modeled here</span>;
    case "unread":
      return <span className="ops-err">not read</span>;
    case "none":
      return <span className="ops-none">none</span>;
    case "set":
      return (
        <>
          <span className="ops-mono">{status.domain}</span>
          <span className="ops-cause">{status.status}</span>
        </>
      );
  }
}

function Plan({ status }: { status: PlanStatus }) {
  if (status.status === "unread") return <span className="ops-err">not read</span>;
  return (
    <>
      {billingLabel({ ...status, status: status.status })}
      {status.mode === "live" ? <span className="ops-mode">live money</span> : null}
    </>
  );
}

/** A crawl-only prospect has no name yet, which is not the same as a record that failed to read. */
function NoName({ row }: { row: ProspectRow }) {
  if (row.record === "crawl_only") return <span className="ops-none">crawl only</span>;
  if (row.record === "missing") return <span className="ops-err">no record</span>;
  return <span className="ops-err">unreadable</span>;
}

function Preview({ link }: { link: PreviewLink }) {
  if (link.status === "no_secret") return <span className="ops-none">no PREVIEW_SHARE_SECRET</span>;
  if (link.status === "unmintable") return <span className="ops-err">{link.reason}</span>;
  return (
    <a className="ops-mono" href={link.url}>
      open
    </a>
  );
}

function dotClass(row: ProspectRow): string {
  if (row.generation === "failed" || row.error !== null || row.qaPassed === false) return "bad";
  if (row.generation === "ready") return "ok";
  return "";
}

function orNone(value: string | null) {
  return value ?? dash();
}

function dash() {
  return <span className="ops-none">not recorded</span>;
}

/** Counts per site bucket, for the filter links. */
export function bucketCounts(rows: readonly ProspectListRow[]): Readonly<Record<PublishBucket, number>> & { all: number } {
  const counts = { outreach: 0, customer_live: 0, offline: 0, private_draft: 0, unread: 0, all: rows.length };
  for (const r of rows) counts[r.site?.publish.bucket ?? "unread"] += 1;
  return counts;
}
