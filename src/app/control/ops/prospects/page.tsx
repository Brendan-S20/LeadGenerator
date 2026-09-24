import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listProspects, type PreviewLink, type ProspectRow } from "@/app/_lib/ops/prospects";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/prospects. Every directory in the prospect store, with what the site
 * store and the subscription store say about it.
 *
 * Cost and duration are shown only where a generation record holds them.
 * Nothing is averaged and nothing is projected: the live model run is still
 * open (STATE.md), so every figure on this page today comes from the handoff
 * channel or a fixture and would be a lie dressed as a measurement if this
 * page summed it into a cost per tenant.
 */
export default async function OpsProspectsPage() {
  await requireOperator();
  const rows = await listProspects();
  const source = currentOpsSourceLabels();

  return (
    <main>
      <div className="ops-head">
        <h1>Prospects</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} record{rows.length === 1 ? "" : "s"}
        </span>
      </div>
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            <SourceText line={source.prospectsEmptySource} />
          </p>
          <p className="ops-empty">{source.prospectsEmpty}</p>
        </>
      ) : (
        <TableRegion
          id="prospects"
          note={
            <>
              <SourceText line={source.prospectsSource} /> Preview links are minted live and
              expire. Vertical reads &quot;not recorded&quot; for every prospect
              until the industry pack is persisted: it is chosen at PLAN time and the generation
              record does not carry it.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Slug</th>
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
                <th scope="col">Subscription</th>
                <th scope="col">Preview</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <Row key={row.slug} row={row} />
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}

function Row({ row }: { row: ProspectRow }) {
  return (
    <tr>
      <td className="ops-mono">
        <a href={`/ops/prospects/${encodeURIComponent(row.slug)}`}>{row.slug}</a>
      </td>
      <td>{row.businessName ?? <NoName row={row} />}</td>
      <td>{orNone(row.city)}</td>
      <td>{row.vertical ?? <span className="ops-none">not recorded</span>}</td>
      <td>
        <span className="ops-state">
          <span className={`ops-dot ${dotClass(row)}`} aria-hidden="true" />
          {row.generation}
        </span>
        {row.failure ? <div className="ops-err ops-wrap">{row.failure.error}</div> : null}
        {row.error ? <div className="ops-err ops-wrap">{row.error}</div> : null}
      </td>
      <td>{orNone(row.channel)}</td>
      <td className="ops-num">{row.costUsd === null ? dash() : `$${row.costUsd.toFixed(4)}`}</td>
      <td className="ops-num">{row.ms === null ? dash() : row.ms}</td>
      <td className="ops-num">{row.pageCount === null ? dash() : row.pageCount}</td>
      <td>{row.qaPassed === null ? dash() : row.qaPassed ? "pass" : <span className="ops-err">fail</span>}</td>
      <td>{row.subscriptionState}</td>
      <td className="ops-wrap">
        <Preview link={row.previewLink} />
      </td>
    </tr>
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
