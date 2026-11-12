import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listProspects } from "@/app/_lib/ops/prospects";
import { loadSiteStatuses, publishFilterOf } from "@/app/_lib/ops/site-status";
import { loadFactsKind, prospectStageOf } from "@/app/_lib/ops/prospect-status";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { bucketCounts, PROSPECTS_CSS, ProspectsTable, StatusFilter, type ProspectListRow } from "@/app/control/ops/prospects/prospects-table";

/**
 * /ops/businesses (was /ops/prospects; issue #169). Every directory in the prospect store, with what the site
 * store, the publish record, the domain table and the subscription store say
 * about it, in the status model's words (issue #168). `?status=outreach|
 * customer_live|offline|private_draft` narrows the list (issue #97). The
 * stage of a claimed business needs the confirm step's gate, read for those
 * rows only. This page draws no action.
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
  const write = await currentWriteSession();

  const all: ProspectListRow[] = [];
  for (const p of prospects) {
    const site = statuses.bySlug.get(p.slug) ?? null;
    const facts = p.subscriptionState === "claimed" ? await loadFactsKind(p.slug) : null;
    all.push({ ...p, site, stage: prospectStageOf(p, site, facts) });
  }
  const rows = filter ? all.filter((r) => (r.site?.publish.bucket ?? "unread") === filter) : all;

  return (
    <main>
      <style>{PROSPECTS_CSS}</style>
      <PageHead
        current="/ops/businesses"
        title="Businesses"
        purpose="Every business we hold a record for, with its stage, what a visitor gets at its address, and its billing. Open one for its full record."
        aside={
          <>
            <span className="ops-note">
              {filter ? `${rows.length} of ${all.length}` : all.length} record{all.length === 1 ? "" : "s"}
            </span>
            <AccessNote write={write} pageHasActions={false} />
          </>
        }
      />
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
            <EmptyState title="No sites in this group." next="Pick another group above, or clear the filter to see every record." href="/ops/businesses" label="Show every record" />
          ) : (
            <TableRegion
              id="prospects"
              note={
                <>
                  <SourceText line={source.prospectsSource} /> Site says what a visitor to the public address gets:
                  an outreach site is public and unpaid, with the unreviewed notice; a customer-approved live site is
                  served by a paid plan. Billing is the subscription record&apos;s own words, never read from
                  publication. A pause is read from the tenant status, not from Stripe. Preview links are minted
                  on request and expire. Vertical reads &quot;not recorded&quot;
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
