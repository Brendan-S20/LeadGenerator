import type { ReactNode } from "react";
import type { CandidatesView, CrawlSummary, FieldGroup } from "@/app/_lib/ops/candidates";
import type { PreviewLink, ProspectRow } from "@/app/_lib/ops/prospects";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { TableRegion } from "../../_components/table-region";

/**
 * The detail page's sections. Synchronous components on purpose: the page
 * does every read before rendering, so these only lay out what the loader
 * already decided may be shown, and a test can render them with
 * `renderToStaticMarkup`.
 *
 * Nothing here renders a form, a button or an action. See `page.tsx`.
 */

export const SECTION_CSS = `
.ops-slug{font-size:18px;overflow-wrap:anywhere}
.ops-sec{margin:28px 0 10px}
.ops-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px 16px;margin:0 0 8px;padding:14px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-kv dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-kv dd{margin:2px 0 0;font-size:14px;font-weight:600;overflow-wrap:anywhere}
.ops-table th[scope=rowgroup]{background:var(--np-surface);position:static;border-bottom:none;font-size:12px;letter-spacing:0;text-transform:none;
  color:var(--np-ink);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ops-table tbody + tbody{border-top:2px solid var(--np-line)}
`;

export function ProspectSummary({ row }: { row: ProspectRow | null }) {
  return (
    <>
      <h2 className="np-h3 ops-sec">Prospect record</h2>
      {row === null ? (
        <p className="ops-empty">
          <SourceText line={currentOpsSourceLabels().prospectNoRecord} /> Candidates are not a prospect record;
          they become facts only through CONFIRM.
        </p>
      ) : (
        <>
          <dl className="ops-kv">
            <KV label="Business">{row.businessName ?? <span className="ops-err">unreadable</span>}</KV>
            <KV label="City">{row.city ?? none()}</KV>
            <KV label="Vertical">{row.vertical ?? none()}</KV>
            <KV label="Generation">
              {row.generation}
              {row.failure ? <div className="ops-err">{row.failure.error}</div> : null}
            </KV>
            <KV label="Channel">{row.channel ?? none()}</KV>
            <KV label="Cost">{row.costUsd === null ? none() : `$${row.costUsd.toFixed(4)}`}</KV>
            <KV label="ms">{row.ms === null ? none() : row.ms}</KV>
            <KV label="Pages">{row.pageCount === null ? none() : row.pageCount}</KV>
            <KV label="QA">{row.qaPassed === null ? none() : row.qaPassed ? "pass" : <span className="ops-err">fail</span>}</KV>
            <KV label="Subscription">{row.subscriptionState}</KV>
            <KV label="Preview">
              <Preview link={row.previewLink} />
            </KV>
          </dl>
          {row.error ? <p className="ops-err">{row.error}</p> : null}
        </>
      )}
    </>
  );
}

export function CandidatesSection({ view }: { view: CandidatesView }) {
  if (view.status === "absent") {
    return (
      <>
        <h2 className="np-h3 ops-sec">Crawl candidates</h2>
        <p className="ops-empty">
          No <span className="ops-mono">candidates.json</span> for this slug. No crawl has written one.
        </p>
      </>
    );
  }

  if (view.status === "error") {
    return (
      <>
        <h2 className="np-h3 ops-sec">Crawl candidates</h2>
        <TableRegion id="candidates" note="candidates.json exists and did not pass the DISCOVER schema. The file is not shown.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Result</th>
                <th scope="col">Error</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="ops-mono">candidates.json</td>
                <td>
                  <span className="ops-state">
                    <span className="ops-dot bad" aria-hidden="true" />
                    unreadable
                  </span>
                </td>
                <td className="ops-err ops-mono">{view.errorName}</td>
              </tr>
            </tbody>
          </table>
        </TableRegion>
      </>
    );
  }

  return (
    <>
      <h2 className="np-h3 ops-sec">Crawl candidates</h2>
      <TableRegion
        id="candidates"
        note={
          <>
            {view.candidateCount} candidate{view.candidateCount === 1 ? "" : "s"} across {view.found.length} field
            {view.found.length === 1 ? "" : "s"}, from <span className="ops-mono">candidates.json</span>. Own-site
            values, unconfirmed: nothing here renders on a site until CONFIRM. Source is the page path only; the
            crawled domain and full URLs are never shown (ruling 2026-09-23d).
          </>
        }
      >
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Value</th>
              <th scope="col">Method</th>
              <th scope="col">Source path</th>
              <th scope="col">Crawled</th>
              <th scope="col">Expires</th>
            </tr>
          </thead>
          {view.found.map((group) => (
            <FieldRows key={group.field} group={group} />
          ))}
        </table>
      </TableRegion>
      {view.missing.length > 0 ? (
        <p className="ops-note" style={{ marginTop: 10 }}>
          Not found by the crawl: <span className="ops-mono">{view.missing.join(", ")}</span>.
        </p>
      ) : null}
      <CrawlLogSection crawl={view.crawl} />
    </>
  );
}

function FieldRows({ group }: { group: FieldGroup }) {
  return (
    <tbody>
      {group.candidates.map((c, i) => (
        <tr key={`${group.field}-${i}`}>
          {i === 0 ? (
            <th scope="rowgroup" rowSpan={group.candidates.length}>
              {group.field}
            </th>
          ) : null}
          <td className="ops-wrap">{c.value}</td>
          <td className="ops-mono">{c.method}</td>
          <td className="ops-mono">{c.sourcePath}</td>
          <td className="ops-num">{day(c.crawledAt)}</td>
          <td className="ops-num">{day(c.expiresAt)}</td>
        </tr>
      ))}
    </tbody>
  );
}

function CrawlLogSection({ crawl }: { crawl: CrawlSummary }) {
  const showVia = crawl.pages.some((p) => p.discoveredVia !== null);
  return (
    <>
      <h2 className="np-h3 ops-sec">Crawl log</h2>
      <dl className="ops-kv">
        <KV label="Started">{stamp(crawl.startedAt)}</KV>
        <KV label="Duration">{`${(crawl.durationMs / 1000).toFixed(1)} s`}</KV>
        <KV label="Requests">{crawl.requests}</KV>
        <KV label="Bytes">{crawl.bytes.toLocaleString("en-US")}</KV>
        <KV label="Stopped by">{crawl.stoppedBy}</KV>
        <KV label="Refusals">{crawl.refusalTotal}</KV>
      </dl>
      <p className="ops-note">
        User agent: <span className="ops-mono">{crawl.userAgent}</span>
      </p>

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Pages
      </h3>
      {crawl.pages.length === 0 ? (
        <p className="ops-empty">The log records no pages.</p>
      ) : (
        <TableRegion id="pages" note="Every page request, in crawl order. Paths only.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Path</th>
                <th scope="col">Outcome</th>
                {showVia ? <th scope="col">Found via</th> : null}
                <th scope="col" className="ops-num">
                  Status
                </th>
                <th scope="col" className="ops-num">
                  Bytes
                </th>
                <th scope="col" className="ops-num">
                  ms
                </th>
              </tr>
            </thead>
            <tbody>
              {crawl.pages.map((p, i) => (
                <tr key={`${p.path}-${i}`}>
                  <td className="ops-mono ops-wrap">{p.path}</td>
                  <td>
                    <span className="ops-state">
                      <span className={`ops-dot ${p.outcome === "fetched" ? "ok" : p.outcome === "redirected" ? "" : "bad"}`} aria-hidden="true" />
                      {p.outcome}
                    </span>
                  </td>
                  {showVia ? <td className="ops-mono">{p.discoveredVia ?? "not recorded"}</td> : null}
                  <td className="ops-num">{p.status ?? "none"}</td>
                  <td className="ops-num">{p.bytes.toLocaleString("en-US")}</td>
                  <td className="ops-num">{Math.round(p.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Robots decisions
      </h3>
      {crawl.robots.length === 0 ? (
        <p className="ops-empty">The log records no robots.txt decision.</p>
      ) : (
        <TableRegion id="robots" note="One row per host of the registered domain, by label.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Host</th>
                <th scope="col">State</th>
                <th scope="col" className="ops-num">
                  Status
                </th>
                <th scope="col" className="ops-num">
                  Crawl delay
                </th>
              </tr>
            </thead>
            <tbody>
              {crawl.robots.map((r, i) => (
                <tr key={`${r.hostLabel}-${i}`}>
                  <td>{r.hostLabel}</td>
                  <td className="ops-mono">{r.state}</td>
                  <td className="ops-num">{r.status ?? "none"}</td>
                  <td className="ops-num">{r.crawlDelaySeconds === undefined ? "none" : `${r.crawlDelaySeconds} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Refusals by reason
      </h3>
      {crawl.refusals.length === 0 ? (
        <p className="ops-empty">No value was refused.</p>
      ) : (
        <TableRegion id="refusals" note="Counts by reason code. A refused value is never stored, so it is never shown.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Reason</th>
                <th scope="col" className="ops-num">
                  Count
                </th>
                <th scope="col">Fields</th>
              </tr>
            </thead>
            <tbody>
              {crawl.refusals.map((r) => (
                <tr key={r.reason}>
                  <td className="ops-mono">{r.reason}</td>
                  <td className="ops-num">{r.count}</td>
                  <td className="ops-mono ops-wrap">{r.fields.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </>
  );
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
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

function none() {
  return <span className="ops-none">not recorded</span>;
}

/** The date part of an ISO timestamp. */
function day(iso: string): string {
  return iso.slice(0, 10);
}

function stamp(iso: string): string {
  return `${iso.slice(0, 10)} ${iso.slice(11, 19)} UTC`;
}
