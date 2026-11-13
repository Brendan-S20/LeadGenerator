import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOpsOffers } from "@/app/_lib/ops/site-offers";
import { offerDayLabel } from "@/app/_lib/site-offers/banner";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";

/** /ops/businesses/offers (was /ops/offers; issue #169; moves into the business record with #170). Issue #67: every owner offer banner and whether a visitor sees it now. Read only; this view changes nothing. */
export default async function OpsOffersPage() {
  await requireOperator();
  const rows = await listOpsOffers();
  const live = rows.filter((r) => r.live).length;

  return (
    <main>
      <PageHead
        current="/ops/businesses/offers"
        title="Offer banners"
        purpose="Every offer a Growth or Command owner set in their account, and whether a visitor sees it now. Read only."
        aside={<span className="ops-note">{live} live</span>}
      />
      <p className="ops-note">
        Offers Growth and Command owners set in /account. Dates are the business&apos;s own calendar days. Live means the site shows
        it right now: in its dates, on a Growth or Command plan, and passing the claims check against the current record.
      </p>

      {rows.length === 0 ? (
        <EmptyState title="No offers set." next="Owners on a Growth or Command plan set offers from their account. Nothing to do here until one does." />
      ) : (
        <TableRegion id="offers" note="Soonest end first. An ended offer stays listed until the owner sets a new one or takes it down.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Offer</th>
                <th scope="col">Dates</th>
                <th scope="col">Status</th>
                <th scope="col">On the site</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ offer, status, live: shown }) => (
                <tr key={offer.slug}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${offer.slug}`}>{offer.slug}</a>
                  </td>
                  <td className="ops-wrap">
                    <strong>{offer.offerText}</strong>
                    {offer.terms ? <p className="ops-note">{offer.terms}</p> : null}
                  </td>
                  <td className="ops-num">
                    {offerDayLabel(offer.startsOn)} to {offerDayLabel(offer.endsOn)}
                  </td>
                  <td>{status}</td>
                  <td>{shown ? "live" : <span className="ops-none">not shown</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
