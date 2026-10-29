import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listProspects } from "@/app/_lib/ops/prospects";
import { loadSiteStatuses, publishFilterOf } from "@/app/_lib/ops/site-status";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { TableRegion } from "../_components/table-region";
import { bucketCounts, PROSPECTS_CSS, ProspectsTable, StatusFilter, type ProspectListRow } from "./prospects-table";

/**
 * /ops/prospects. Every directory in the prospect store, with what the site
 * store, the publish record, the domain table and the subscription store say
 * about it. `?status=live|offline|preview` narrows the list (issue #97).
 *
 * Cost and duration are shown only where a generation record holds them.
 * Nothing is averaged and nothing is projected: the live model run is still
 * open (STATE.md), so every figure on this page today comes from the handoff
 * channel or a fixture and would be a lie dressed as a measurement if this
 * page summed it into a cost per tenant.
 */
export default async function OpsProspectsPage({ searchParams }: { searchParams: Promise<{ status?: string | string[] }> }) {
  await requireOperator();
  const prospects = await listProspects();
  const statuses = await loadSiteStatuses(prospects.map((p) => p.slug));
  const source = currentOpsSourceLabels();
  const filter = publishFilterOf((await searchParams).status);

  const all: ProspectListRow[] = prospects.map((p) => ({ ...p, site: statuses.bySlug.get(p.slug) ?? null }));
  const rows = filter ? all.filter((r) => (r.site?.publish.bucket ?? "unread") === filter) : all;

  return (
    <main>
      <style>{PROSPECTS_CSS}</style>
      <div className="ops-head">
        <h1>Prospects</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {filter ? `${rows.length} of ${all.length}` : all.length} record{all.length === 1 ? "" : "s"}
        </span>
      </div>
      {all.length === 0 ? (
        <>
          <p className="ops-note">
            <SourceText line={source.prospectsEmptySource} />
          </p>
          <p className="ops-empty">{source.prospectsEmpty}</p>
        </>
      ) : (
        <>
          <StatusFilter current={filter} counts={bucketCounts(all)} />
          {rows.length === 0 ? (
            <p className="ops-empty">No {filter} sites.</p>
          ) : (
            <TableRegion
              id="prospects"
              note={
                <>
                  <SourceText line={source.prospectsSource} /> Live means the stored record says the public host
                  serves the site: published, and a plan that serves. A pause is read from the tenant status, not
                  from Stripe. Preview links are minted live and expire. Vertical reads &quot;not recorded&quot;
                  for every prospect until the industry pack is persisted: it is chosen at PLAN time and the
                  generation record does not carry it.
                </>
              }
            >
              <ProspectsTable rows={rows} />
            </TableRegion>
          )}
        </>
      )}
    </main>
  );
}
