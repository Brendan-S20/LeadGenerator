import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listSubscriptions } from "@/app/_lib/ops/subscriptions";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { currentWriteSession } from "@/app/_lib/ops/write-session";
import { lifecycleNeedsAttention } from "@/app/_lib/ops/customer-write";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { lifecycleBanner } from "@/app/control/ops/subscriptions/banners";
import { LIFECYCLE_CSS, LifecycleAttentionView, LifecycleBannerView, SubscriptionRowView } from "@/app/control/ops/subscriptions/sections";

/**
 * /ops/businesses/subscriptions (was /ops/subscriptions; issue #169). Every subscription record, with its receipts.
 *
 * TEST comes from the record, never from the environment. A record whose
 * receipts say `test: true`, or whose session id is a `cs_test` one, is marked
 * on every line it appears on. Nothing on this page implies that any of it is
 * money that moved: no totals, no monthly recurring revenue, no projection.
 * The billing loop settles instantly against a fake (STATE.md sprint e) and a
 * total would read as revenue the moment someone screenshotted it.
 *
 * Slice 6d (ADR-0022 decision 6d, INV-28 ruling 2026-09-27, L1 to L10): a
 * write-capable named operator sees a Controls column whose links open the
 * confirm page for pause, cancel and send sign-in link; a read-only session
 * sees none. Above the table, the outcome or refusal banner from the last act,
 * `audit=failed` when its row did not land (ADR-0024), and the customers still
 * owed a lifecycle notice (L5, L6). The Owner column says whether an address
 * is on file and never shows it (L8: the operator never sees the address a
 * sign-in link goes to).
 */
export default async function OpsSubscriptionsPage({
  searchParams,
}: {
  searchParams: Promise<{ life?: string; code?: string; notice?: string; slug?: string; retry?: string; audit?: string | string[]; lost?: string | string[] }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const rows = await listSubscriptions();
  const source = currentOpsSourceLabels();
  const write = await currentWriteSession();
  const attention = await lifecycleNeedsAttention();
  const banner = lifecycleBanner(q, attention?.some((item) => item.slug === q.slug) ?? false);
  const auditNote = auditFailedBanner(q.audit);

  return (
    <main>
      <style>{LIFECYCLE_CSS}</style>
      <LifecycleBannerView banner={banner} auditNote={auditNote} />
      <LifecycleAttentionView items={attention} />
      <PageHead
        current="/ops/businesses/subscriptions"
        title="Subscriptions"
        purpose="Every subscription record in the billing dimension's words, with its receipts. Pause, cancel and send a sign-in link from here."
        aside={
          <>
            <span className="ops-note">
              {rows.length} record{rows.length === 1 ? "" : "s"}
            </span>
            <AccessNote write={write} pageHasActions={true} />
          </>
        }
      />
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            <SourceText line={source.subscriptionsEmptySource} />
          </p>
          <p className="ops-empty">{source.subscriptionsEmpty}</p>
        </>
      ) : (
        <TableRegion
          id="subscriptions"
          note={
            <>
              <SourceText line={source.subscriptionsSource} /> Billing is the record&apos;s own state in the
              status model&apos;s words (No plan, Checkout pending, Active, Past due, Canceled); nothing here is read
              from whether a site is public. Test is read from the record itself, never assumed from the
              environment. The stored states and their legal transitions are in src/app/_lib/billing/state.ts.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Slug</th>
                {write ? <th scope="col">Controls</th> : null}
                <th scope="col">Billing</th>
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
                <SubscriptionRowView key={row.slug} row={row} write={write !== null} />
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
