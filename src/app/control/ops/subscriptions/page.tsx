import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listSubscriptions, type SubscriptionRow } from "@/app/_lib/ops/subscriptions";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/subscriptions. Every subscription record, with its receipts.
 *
 * TEST comes from the record, never from the environment. A record whose
 * receipts say `test: true`, or whose session id is a `cs_test` one, is marked
 * on every line it appears on. Nothing on this page implies that any of it is
 * money that moved: no totals, no monthly recurring revenue, no projection.
 * The billing loop settles instantly against a fake (STATE.md sprint e) and a
 * total would read as revenue the moment someone screenshotted it.
 */
export default async function OpsSubscriptionsPage() {
  await requireOperator();
  const rows = await listSubscriptions();

  return (
    <main>
      <div className="ops-head">
        <h1>Subscriptions</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} record{rows.length === 1 ? "" : "s"}
        </span>
      </div>
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            Source: <span className="ops-mono">data/subscriptions/*.json</span>.
          </p>
          <p className="ops-empty">No subscription records on disk.</p>
        </>
      ) : (
        <TableRegion
          id="subscriptions"
          note={
            <>
              Source: <span className="ops-mono">data/subscriptions/*.json</span>. The{" "}
              <span className="ops-mono">checkout/</span> directory beside them holds provider
              sessions, not subscriptions, and is not listed here. States and their legal
              transitions live in src/app/_lib/billing/state.ts. TEST is read from the record
              itself, never assumed from the environment.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Slug</th>
                <th scope="col">State</th>
                <th scope="col">Tier</th>
                <th scope="col" className="ops-num">
                  Price
                </th>
                <th scope="col">Owner</th>
                <th scope="col">Claimed</th>
                <th scope="col">Started</th>
                <th scope="col">Period end</th>
                <th scope="col">Canceled</th>
                <th scope="col">First published</th>
                <th scope="col">Receipts</th>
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

function Row({ row }: { row: SubscriptionRow }) {
  return (
    <tr>
      <td className="ops-mono">{row.slug}</td>
      <td>
        <span className="ops-state">
          <span className={`ops-dot ${dotClass(row)}`} aria-hidden="true" />
          {row.state}
        </span>
        {row.test ? (
          <div className="ops-test" title="The record says this money was not real">
            TEST
          </div>
        ) : null}
      </td>
      <td>{row.tierName ?? (row.tier ? <span className="ops-err">unknown tier: {row.tier}</span> : dash())}</td>
      <td className="ops-num">{row.priceUsd === null ? dash() : `$${row.priceUsd}`}</td>
      <td className="ops-wrap">{row.ownerEmail ?? dash()}</td>
      <td>{stamp(row.claimedAt)}</td>
      <td>{stamp(row.startedAt)}</td>
      <td>{stamp(row.currentPeriodEnd)}</td>
      <td>{stamp(row.canceledAt)}</td>
      <td>{stamp(row.publishedAt)}</td>
      <td className="ops-wrap">
        {row.receipts.length === 0 ? (
          dash()
        ) : (
          <details className="ops-body">
            <summary>
              {row.receipts.length} receipt{row.receipts.length === 1 ? "" : "s"}
            </summary>
            <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
              {row.receipts.map((receipt) => (
                <li key={receipt.key}>
                  {receipt.test ? <span className="ops-test">TEST </span> : null}
                  {stamp(receipt.at)}, {receipt.tier}, ${receipt.priceUsd}.00, {receipt.type}
                </li>
              ))}
            </ul>
          </details>
        )}
      </td>
    </tr>
  );
}

function dotClass(row: SubscriptionRow): string {
  if (row.state === "active") return "ok";
  if (row.state === "past_due") return "bad";
  return "";
}

/** ISO, not a locale format: this page is read by one operator who wants the
 * same string that is in the file, and a locale render would differ between
 * the server and anyone reading a screenshot of it. */
function stamp(value: string | null) {
  if (!value) return dash();
  return <span className="ops-mono">{value.replace("T", " ").replace(/\.\d+Z$/, "Z")}</span>;
}

function dash() {
  return <span className="ops-none">not set</span>;
}
