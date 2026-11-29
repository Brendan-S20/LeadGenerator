import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOpsOffers } from "@/app/_lib/ops/site-offers";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { offerDayLabel } from "@/app/_lib/site-offers/banner";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { OfferTakedownForm, TAKEDOWN_CSS, takedownResultLine } from "./takedown-form";

/**
 * /ops/businesses/offers (was /ops/offers; issue #169; moves into the business record with #170). Issue #67: every owner
 * offer banner and whether a visitor sees it now. Issue #211 (Terms §5): a write-capable named session also gets Take down
 * per offer (`/ops/offers/act`), logged in ops_audit with a reason; a read-only session sees the same list and no control.
 */

export const dynamic = "force-dynamic";

export default async function OpsOffersPage({ searchParams }: { searchParams: Promise<{ takedown?: string | string[]; audit?: string | string[] }> }) {
  await requireOperator();
  const rows = await listOpsOffers();
  const live = rows.filter((r) => r.live).length;
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const q = await searchParams;
  const result = takedownResultLine(q.takedown);
  const auditNote = auditFailedBanner(q.audit);

  return (
    <main>
      <style>{TAKEDOWN_CSS}</style>
      <PageHead
        current="/ops/businesses/offers"
        title="Offer banners"
        purpose="Every offer a Growth or Command owner set in their account, and whether a visitor sees it now. Ops may take one down (Terms §5)."
        aside={<span className="ops-note">{live} live</span>}
      />
      <p className="ops-note">
        Offers Growth and Command owners set in /account. Dates are the business&apos;s own calendar days. Live means the site shows
        it right now: in its dates, on a Growth or Command plan, and passing the claims check against the current record.
      </p>
      {result ? (
        <p className="ops-offer-banner" role="status">
          {result}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-offer-audit" role="alert">
          {auditNote}
        </p>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState title="No offers set." next="Owners on a Growth or Command plan set offers from their account. Nothing to do here until one does." />
      ) : (
        <TableRegion id="offers" note="Soonest end first. An ended offer stays listed until the owner sets a new one or it is taken down.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Offer</th>
                <th scope="col">Dates</th>
                <th scope="col">Status</th>
                <th scope="col">On the site</th>
                {csrf ? <th scope="col">Take down</th> : null}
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
                    {offer.price ? <p className="ops-note">{offer.price}</p> : null}
                    {offer.terms ? <p className="ops-note">{offer.terms}</p> : null}
                  </td>
                  <td className="ops-num">
                    {offerDayLabel(offer.startsOn)} to {offerDayLabel(offer.endsOn)}
                  </td>
                  <td>{status}</td>
                  <td>{shown ? "live" : <span className="ops-none">not shown</span>}</td>
                  {csrf ? (
                    <td>
                      <OfferTakedownForm offer={offer} csrf={csrf} />
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
