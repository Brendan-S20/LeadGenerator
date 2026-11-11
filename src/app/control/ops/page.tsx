import { requireOperator } from "@/app/_lib/ops/require-operator";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { collectDashboard } from "@/app/_lib/ops/dashboard";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { ActivityFeed, DASHBOARD_CSS, KpiTiles, NeedsAttention, ServiceHealth } from "./_components/dashboard-sections";
import { TableRegion } from "./_components/table-region";
import { OpsLeadCounts } from "./_components/lead-counts";
import { loadOpsLeadView } from "@/app/_lib/leads/counts";
import { serviceHealthFromEnv } from "@/app/_lib/ops/service-health";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { AccessNote } from "./_components/access-note";

/**
 * /ops. The operator dashboard (ADR-0022 slice 1, read only): live KPI tiles,
 * a needs-attention queue, and a recent-activity feed, then the two state
 * breakdowns the console has always carried.
 *
 * Every number is a store read (files, or the live database in postgres mode,
 * following DATA_BACKEND; see `dashboard.ts` and `source.ts`). Read the caveats,
 * not just the figures: a prospect record is an operator's input rather than a
 * lead, a subscription marked TEST is not revenue, and a metric a store does not
 * model yet is labeled as such rather than shown as a zero. This page adds no
 * POST, action or form (INV-28 clause 5).
 *
 * Issue #168: service health first (alert delivery, transactional email, every
 * visitor form), read from the environment and the code flags; the site tiles
 * count outreach and customer sites apart; the access line says what this
 * session can do, which on this page is look.
 */

export default async function OpsOverviewPage() {
  await requireOperator();
  const view = await collectDashboard();
  const source = currentOpsSourceLabels();
  const leads = await loadOpsLeadView();
  const health = serviceHealthFromEnv();
  const write = await currentWriteSession();

  return (
    <main>
      <style>{DASHBOARD_CSS}</style>
      <div className="ops-head">
        <h1>Back house</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {source.overviewBadge}
        </span>
        <AccessNote write={write} pageHasActions={false} />
      </div>
      <p className="ops-note">
        <SourceText line={source.overviewCounts} /> A prospect record is operator input, not a lead. A subscription
        marked TEST is not revenue. {source.overviewScope}
      </p>
      <p className="ops-note">
        <a href="/ops/change-requests">Open owner change requests</a>
        {" · "}
        <a href="/ops/domains">Owner domains</a>
        {" · "}
        <a href="/ops/intake">Start requests</a>
        {" · "}
        <a href="/ops/offers">Offer banners</a>
        {" · "}
        <a href="/ops/gallery">Owner gallery</a>
        {" · "}
        <a href="/ops/takedowns">Take-down requests</a>
        {/* Issue #174: linked only while SHOP_ENABLED is on. */}
        {shopEnabled() ? (
          <>
            {" · "}
            <a href="/ops/shop">Stripe Connect</a>
            {" · "}
            <a href="/ops/shop/catalog">Shop catalogs</a>
          </>
        ) : null}
      </p>

      <ServiceHealth view={health} />
      <KpiTiles view={view} />
      <NeedsAttention view={view} />
      <ActivityFeed view={view} />

      <h2 className="np-h3" style={{ margin: "28px 0 10px" }}>
        Subscriptions by state
      </h2>
      <TableRegion
        id="by-state"
        note="The state machine in src/app/_lib/billing/state.ts. Every record, including canceled."
      >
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

      <h2 className="np-h3" style={{ margin: "20px 0 10px" }}>
        Generation by state
      </h2>
      <TableRegion
        id="by-generation"
        note={<>{source.generatingNote} See src/app/_lib/ops/prospects.ts.</>}
      >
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

      <OpsLeadCounts view={leads} />
    </main>
  );
}
