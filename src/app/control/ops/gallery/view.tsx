import { OPS_GALLERY_STATUS_TEXT, type OpsGalleryRow } from "@/app/_lib/ops/owner-gallery";
import { TableRegion } from "../_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";

/** The existing typed-slug confirm step for an approved photo (ADR-0022); this view itself writes nothing. */
const withdrawHref = (slug: string, mediaId: string) =>
  `/ops/uploads/confirm?action=withdraw&slug=${encodeURIComponent(slug)}&id=${encodeURIComponent(mediaId)}`;

/** The /ops/gallery body, apart from the gate so it renders in a test. Read only; it holds no form. */
export function OpsGalleryView({ rows }: { rows: readonly OpsGalleryRow[] }) {
  const showing = rows.filter((r) => r.status === "showing").length;
  return (
    <main>
      <PageHead
        current="/ops/media/gallery"
        title="Owner gallery"
        purpose="Before and after pairs owners made in their account, and whether a visitor sees each one now."
        aside={
          <span className="ops-note">
            {showing} of {rows.length} showing
          </span>
        }
      />
      <p className="ops-note">
        Before and after pairs Growth and Command owners made in /account, captioned in their own words. Showing means a visitor
        sees the pair right now: on a Growth or Command plan, both photos approved under a live grant, and the caption passing the
        claims check against the current record. To take a photo down, withdraw it (the same typed-slug confirm as /ops/uploads); its
        pair goes off the site on the next request.
      </p>

      {rows.length === 0 ? (
        <p className="ops-empty">No pairs yet.</p>
      ) : (
        <TableRegion id="gallery" note="By tenant, then the order the owner set.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">#</th>
                <th scope="col">Caption</th>
                <th scope="col">Photos</th>
                <th scope="col">On the site</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ pair, status }, i) => (
                <tr key={pair.id}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${pair.slug}`}>{pair.slug}</a>
                  </td>
                  <td className="ops-num">{rows.slice(0, i + 1).filter((r) => r.pair.slug === pair.slug).length}</td>
                  <td className="ops-wrap">
                    <strong>{pair.caption}</strong>
                  </td>
                  <td className="ops-wrap">
                    <a className="ops-danger" href={withdrawHref(pair.slug, pair.beforeMediaId)}>
                      Withdraw before
                    </a>
                    {" · "}
                    <a className="ops-danger" href={withdrawHref(pair.slug, pair.afterMediaId)}>
                      Withdraw after
                    </a>
                    <p className="ops-note">
                      {pair.beforeMediaId.slice(0, 8)}, {pair.afterMediaId.slice(0, 8)}
                    </p>
                  </td>
                  <td>{status === "showing" ? OPS_GALLERY_STATUS_TEXT.showing : <span className="ops-none">{OPS_GALLERY_STATUS_TEXT[status]}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
