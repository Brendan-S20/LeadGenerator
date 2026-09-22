import { requireOperator } from "@/app/_lib/ops/require-operator";
import { collectOverview } from "@/app/_lib/ops/overview";
import { TableRegion } from "./_components/table-region";

/**
 * /ops. Counts and nothing else, each one a count of files on disk.
 *
 * Read the caveat on the page, not just the numbers: a prospect record is an
 * operator's input rather than a lead, and a subscription marked TEST is not
 * revenue. Unit economics live with the analyst and in
 * `docs/00-business-case.md`; this page is an inventory.
 */
export default async function OpsOverviewPage() {
  await requireOperator();
  const overview = await collectOverview();

  return (
    <main>
      <div className="ops-head">
        <h1>Back house</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          Read only. Phase 1 file stores.
        </span>
      </div>
      <p className="ops-note">
        Every number here counts files in <span className="ops-mono">data/</span>, nothing more. A
        prospect record is operator input, not a lead. A subscription marked TEST is not revenue.
        These stores are single instance by construction (ADR-0012), so what this console shows is
        what this one process can see.
      </p>

      <dl className="ops-cards">
        <Card label="Prospects" value={overview.prospects} sub={`${overview.generationByState.none} with no site yet`} />
        <Card
          label="Generated sites"
          value={overview.generatedSites}
          sub={`${overview.generationByState.failed} failed, ${overview.generationByState.generating} in progress`}
        />
        <Card
          label="Subscriptions"
          value={overview.subscriptions}
          sub={`${overview.subscriptionsMarkedTest} marked TEST`}
        />
        <Card label="Interest submissions" value={overview.interestSubmissions} sub="from the landing page form" />
        <Card label="Outbox messages" value={overview.outboxMessages} sub="transactional fakes, never sent" />
      </dl>

      <h2 className="np-h3" style={{ margin: "0 0 10px" }}>
        Subscriptions by state
      </h2>
      <TableRegion
        id="by-state"
        note="The state machine in src/app/_lib/billing/state.ts. Every record, including canceled."
      >
        <table className="ops-table">
          <thead>
            <tr>
              {Object.keys(overview.subscriptionsByState).map((state) => (
                <th key={state} scope="col">
                  {state}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {Object.entries(overview.subscriptionsByState).map(([state, count]) => (
                <td key={state} className="ops-num">
                  {count}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </TableRegion>

      <h2 className="np-h3" style={{ margin: "20px 0 10px" }}>
        Generation by state
      </h2>
      <TableRegion
        id="by-generation"
        note={
          <>
            &quot;In progress&quot; is inferred from a half written site directory, not recorded:
            the single flight map lives in process. See src/app/_lib/ops/prospects.ts.
          </>
        }
      >
        <table className="ops-table">
          <thead>
            <tr>
              {Object.keys(overview.generationByState).map((state) => (
                <th key={state} scope="col">
                  {state}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              {Object.entries(overview.generationByState).map(([state, count]) => (
                <td key={state} className="ops-num">
                  {count}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </TableRegion>
    </main>
  );
}

function Card({ label, value, sub }: { label: string; value: number; sub: string }) {
  return (
    <div className="ops-card">
      <dt>{label}</dt>
      <dd>
        {value}
        <span className="ops-sub">{sub}</span>
      </dd>
    </div>
  );
}
