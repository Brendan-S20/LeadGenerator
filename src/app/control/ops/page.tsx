import { requireOperator } from "@/app/_lib/ops/require-operator";
import { collectDashboard } from "@/app/_lib/ops/dashboard";
import { homeActions } from "@/app/_lib/ops/home-actions";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { ActivityFeed, DASHBOARD_CSS, KpiTiles, NeedsAttention, ServiceHealth } from "./_components/dashboard-sections";
import { Diagnostics, NeedsActionToday, Pipeline, StageCounts } from "./_components/home-sections";
import { TableRegion } from "./_components/table-region";
import { OpsLeadCounts } from "./_components/lead-counts";
import { PageHead } from "./_components/page-head";
import { OpsShell } from "./_components/shell";
import { loadOpsLeadView } from "@/app/_lib/leads/counts";
import { serviceHealthFromEnv } from "@/app/_lib/ops/service-health";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { AccessNote } from "./_components/access-note";

/**
 * /ops, Home (issue #169). Four things, in this order: what needs action
 * today, with the business, the task, its priority, due time, owner and one
 * next action, overdue first; the pipeline in the status model's words, with
 * outreach and paid live sites apart; service health (issue #168); recent
 * activity. The raw counts, the state tables, the source notes and the
 * queue's own tables sit under Diagnostics, collapsed.
 *
 * Every number is a store read (`dashboard.ts`, following DATA_BACKEND); a
 * figure a store does not model is labeled, never shown as a zero. This page
 * adds no POST, action or form (INV-28 clause 5): the next-action buttons are
 * plain links to a page or a confirm page. The shell is drawn here rather
 * than by a layout because Home is the one page at the destination's root.
 */

export default async function OpsHomePage() {
  await requireOperator();
  const now = new Date();
  const view = await collectDashboard();
  const source = currentOpsSourceLabels();
  const leads = await loadOpsLeadView(now);
  const health = serviceHealthFromEnv();
  const write = await currentWriteSession();
  const actions = homeActions(view.needsAttention, now, view.businessNames);

  return (
    <OpsShell active="home">
      <main>
        <style>{DASHBOARD_CSS}</style>
        <PageHead
          current="/ops"
          title="Home"
          purpose="What needs action today, where every business stands, and whether the service is working."
          aside={<AccessNote write={write} pageHasActions={false} />}
        />

        <NeedsActionToday actions={actions} now={now} />
        <Pipeline view={view.pipeline ?? null} />
        <ServiceHealth view={health} />
        <OpsLeadCounts view={leads} />
        <ActivityFeed view={view} />

        <Diagnostics>
          <h3>Source</h3>
          <p className="ops-note">
            {source.overviewBadge}. <SourceText line={source.overviewCounts} /> A prospect record is operator input, not a lead. A
            subscription marked TEST is not revenue. {source.overviewScope}
          </p>

          <h3>Counts</h3>
          <KpiTiles view={view} />

          <h3>Businesses by stage</h3>
          <TableRegion id="by-stage" note="The customer stage of every record, from src/app/_lib/status/model.ts. The six pipeline tiles above show the ones that move.">
            <StageCounts view={view} />
          </TableRegion>

          <h3>Subscriptions by state</h3>
          <TableRegion id="by-state" note="The state machine in src/app/_lib/billing/state.ts. Every record, including canceled.">
            <table className="ops-table">
              <thead>
                <tr>
                  {Object.keys(view.overview.subscriptionsByState).map((state) => (
                    <th key={state} scope="col">
                      {state}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {Object.entries(view.overview.subscriptionsByState).map(([state, count]) => (
                    <td key={state} className="ops-num">
                      {count}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </TableRegion>

          <h3>Generation by state</h3>
          <TableRegion id="by-generation" note={<>{source.generatingNote} See src/app/_lib/ops/prospects.ts.</>}>
            <table className="ops-table">
              <thead>
                <tr>
                  {Object.keys(view.overview.generationByState).map((state) => (
                    <th key={state} scope="col">
                      {state}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {Object.entries(view.overview.generationByState).map(([state, count]) => (
                    <td key={state} className="ops-num">
                      {count}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </TableRegion>

          <h3>Needs attention, by category</h3>
          <NeedsAttention view={view} />
        </Diagnostics>
      </main>
    </OpsShell>
  );
}
