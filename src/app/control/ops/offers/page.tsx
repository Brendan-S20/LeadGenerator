import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOpsOffers } from "@/app/_lib/ops/site-offers";
import { offerDayLabel } from "@/app/_lib/site-offers/banner";
import { TableRegion } from "../_components/table-region";

/** Issue #67: every owner offer banner and whether a visitor sees it now. Read only; this view changes nothing. */
export default async function OpsOffersPage() {
  await requireOperator();
  const rows = await listOpsOffers();
  const live = rows.filter((r) => r.live).length;

  return (
    <main>
      <div className="ops-head">
        <h1>Offer banners</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {live} live
        </span>
      </div>
      <p className="ops-note">
        Offers Growth and Command owners set in /account. Dates are the business&apos;s own calendar days. Live means the site shows
        it right now: in its dates, on a Growth or Command plan, and passing the claims check against the current record.
      </p>

      {rows.length === 0 ? (
        <p className="ops-empty">No offers set.</p>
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
