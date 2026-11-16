import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listProspects } from "@/app/_lib/ops/prospects";
import { loadSiteStatuses } from "@/app/_lib/ops/site-status";
import { loadFactsKind, prospectStageOf } from "@/app/_lib/ops/prospect-status";
import { businessTasksBySlug } from "@/app/_lib/ops/business-tasks";
import { applyBusinessFilters, businessFiltersOf, type BusinessListRow } from "@/app/_lib/ops/business-list";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { PROSPECTS_CSS, ProspectsTable } from "@/app/control/ops/prospects/prospects-table";
import { BusinessesList, BusinessFilterBar, BUSINESSES_CSS } from "./businesses-view";

/**
 * /ops/businesses (was /ops/prospects; issues #169 and #170). Every business
 * we hold a record for, by name, with its customer stage, what a visitor gets
 * at its address, its plan, the one next action and when it last changed, in
 * the status model's words (issue #168). Filters for stage, site visibility,
 * billing and tasks due are GET links; `?status=` from #97 still filters by
 * site. `?view=detail` is the technical table (slug, channel, cost, timing,
 * QA). This page draws no write action.
 *
 * Tasks come from the same work queue Home reads (`collectDashboard`,
 * `homeActions`), so a business's next action here and its row on Home agree.
 * Cost and duration are shown only where a generation record holds them and
 * are never summed (the live model run is still open, STATE.md).
 */
export default async function OpsBusinessesPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireOperator();
  const now = new Date();
  const prospects = await listProspects();
  const statuses = await loadSiteStatuses(prospects.map((p) => p.slug));
  const source = currentOpsSourceLabels();
  const filters = businessFiltersOf(await searchParams);
  const write = await currentWriteSession();
  const tasks = await businessTasksBySlug(now);

  const all: BusinessListRow[] = [];
  for (const p of prospects) {
    const site = statuses.bySlug.get(p.slug) ?? null;
    const facts = p.subscriptionState === "claimed" ? await loadFactsKind(p.slug) : null;
    all.push({ prospect: p, site, stage: prospectStageOf(p, site, facts), tasks: tasks.get(p.slug) ?? [] });
  }
  const rows = applyBusinessFilters(all, filters);

  return (
    <main>
      <style>{BUSINESSES_CSS}</style>
      <style>{PROSPECTS_CSS}</style>
      <PageHead
        current="/ops/businesses"
        title="Businesses"
        purpose="Every business we hold a record for: where it stands, what a visitor sees, its plan, and the next thing to do. Open one for its full record."
        aside={
          <>
            <span className="ops-note">
              {rows.length === all.length ? all.length : `${rows.length} of ${all.length}`} business{all.length === 1 ? "" : "es"}
            </span>
            <AccessNote write={write} pageHasActions={false} />
          </>
        }
      />
      {all.length === 0 ? (
        <>
          <EmptyState
            title="No businesses yet."
            next="A business record is made from a request in the Requests inbox (Create business record), or with the CLI import."
            href="/ops/requests"
            label="Open Requests"
          />
          <p className="ops-note" style={{ marginTop: 12 }}>
            <SourceText line={source.prospectsEmptySource} />
          </p>
        </>
      ) : (
        <>
          <BusinessFilterBar filters={filters} rows={all} />
          {filters.detail ? (
            rows.length === 0 ? (
              <EmptyState title="No business matches these filters." next="Clear a filter above." href="/ops/businesses?view=detail" label="Clear the filters" />
            ) : (
              <TableRegion
                id="prospects"
                note={
                  <>
                    <SourceText line={source.prospectsSource} /> The technical view: slug, generation channel, cost, timing, pages and QA, as
                    each generation record holds them. Nothing is averaged or projected.
                  </>
                }
              >
                <ProspectsTable rows={rows.map((r) => ({ ...r.prospect, site: r.site, stage: r.stage }))} />
              </TableRegion>
            )
          ) : (
            <BusinessesList rows={rows} filters={filters} />
          )}
        </>
      )}
    </main>
  );
}
