import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadStockLibraryForOps, type StockSubjectView } from "@/app/_lib/ops/stock";
import type { StockPhotoRow } from "@/app/_lib/media/stock-tables";
import type { ReactNode } from "react";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/stock. The stock library, read only. ADR-0020 decision 3, INV-29
 * bounds 6 and 7, INV-28 clause 5.
 *
 * What the reviewer needs to review a photo: its status, its subject, the
 * subject's "reject if" notes from the allowlist, the photo's own Pexels page
 * and the photographer, and the library id the CLI takes. Plus the prominent
 * link to Pexels the API Guidelines ask for wherever search results are
 * shown, which INV-29 bound 6 puts on this surface.
 *
 * No write control of any kind. Approval, rejection and withdrawal are the
 * operator CLI's named acts (`npm run stock -- approve ...`), never a button
 * here: INV-28 keeps sign-in and sign-out the only writes under /ops.
 */

const STATUS_DOT: Readonly<Record<StockPhotoRow["status"], string>> = {
  pending: "",
  approved: "ok",
  rejected: "bad",
  withdrawn: "bad",
};

/** Two additions to the ops surface, local to this page: the prominent provider link and pack spacing. */
const STOCK_CSS = `
.ops-stock-provider{margin:0 0 16px}
.ops-stock-provider a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);font-size:16px;font-weight:800;text-decoration:none}
.ops-stock-pack{margin:0 0 32px}
.ops-stock-pack h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-stock-pack .ops-scroll{margin-bottom:20px}
`;

function when(iso: string | null): string {
  return iso ? iso.replace("T", " ").replace(/\.\d+Z$/, "Z") : "";
}

function SubjectNote({ subject }: { subject: StockSubjectView }) {
  return (
    <>
      <strong>{subject.id}</strong>, searched as <span className="ops-mono">{subject.query}</span>. Alt text: {subject.alt}{" "}
      <strong>Reject if:</strong> {subject.rejectIf}
    </>
  );
}

function PhotoTable({ id, note, photos }: { id: string; note: ReactNode; photos: readonly StockPhotoRow[] }) {
  return (
    <TableRegion id={id} note={note}>
      <table className="ops-table">
        <thead>
          <tr>
            <th scope="col">Status</th>
            <th scope="col">Pexels page</th>
            <th scope="col">Photographer</th>
            <th scope="col" className="ops-num">
              Size
            </th>
            <th scope="col">Licence</th>
            <th scope="col">Retrieved</th>
            <th scope="col">Reviewed</th>
            <th scope="col">Library id</th>
          </tr>
        </thead>
        <tbody>
          {photos.map((photo) => (
            <tr key={photo.id}>
              <td>
                <span className="ops-state">
                  <span className={`ops-dot ${STATUS_DOT[photo.status]}`} aria-hidden="true" />
                  {photo.status}
                </span>
              </td>
              <td>
                <a href={photo.providerPageUrl} rel="noreferrer">
                  Photo {photo.providerPhotoId} on Pexels
                </a>
              </td>
              <td>
                <a href={photo.photographerUrl} rel="noreferrer">
                  {photo.photographerName}
                </a>
              </td>
              <td className="ops-num">
                {photo.width} x {photo.height}
              </td>
              <td>{photo.licenseName}</td>
              <td className="ops-mono">{when(photo.retrievedAt)}</td>
              <td>
                {photo.reviewedBy ? (
                  <>
                    {photo.reviewedBy} <span className="ops-mono">{when(photo.reviewedAt)}</span>
                  </>
                ) : (
                  <span className="ops-none">not yet</span>
                )}
              </td>
              <td className="ops-mono">{photo.id}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </TableRegion>
  );
}

export default async function OpsStockPage() {
  await requireOperator();
  const view = await loadStockLibraryForOps();

  return (
    <main>
      <style>{STOCK_CSS}</style>
      <div className="ops-head">
        <h1>Stock library</h1>
        {view.state === "ready" ? (
          <span className="ops-note" style={{ margin: 0 }}>
            {view.total} photo{view.total === 1 ? "" : "s"}: {view.counts.pending} pending, {view.counts.approved} approved,{" "}
            {view.counts.rejected} rejected, {view.counts.withdrawn} withdrawn
          </span>
        ) : null}
      </div>

      <p className="ops-stock-provider">
        <a href={view.providerLink.url} rel="noreferrer">
          {view.providerLink.label}
        </a>
      </p>

      <p className="ops-note">
        Every photo here came from Pexels by operator search. Only approved photos are ever placed on a site. Approval is a
        named act from the command line, never from this page: <span className="ops-mono">npm run stock -- approve &lt;id&gt; --operator &quot;Your Name&quot; --attest</span>.
        Approving attests, for every trade in the pack, that the photo shows no person, no mark or lettering, no identifiable
        building, no finished result of the trade, nothing that reads as a before or an after, and no work of art (INV-29 bound 3).
        Open each photo on its Pexels page at full size before you approve it.
      </p>

      {view.state === "files" ? (
        <p className="ops-empty">
          The stock library lives in the database only. This console is reading <span className="ops-mono">DATA_BACKEND=files</span>,
          so there is nothing to show here.
        </p>
      ) : view.state === "not_wired" ? (
        <p className="ops-empty">The stock library tables are not wired into the database provider yet. {view.reason}</p>
      ) : (
        <>
          {view.packs.map((pack) => (
            <section key={pack.pack} aria-labelledby={`pack-${pack.pack}`} className="ops-stock-pack">
              <h2 id={`pack-${pack.pack}`}>{pack.label}</h2>
              <p className="ops-note">Approval here attests for: {pack.examples.join(", ")}.</p>
              {pack.subjects.map((subject) =>
                subject.photos.length === 0 ? (
                  <p key={subject.id} className="ops-note">
                    <strong>{subject.id}</strong>: no photos fetched. <span className="ops-mono">npm run stock -- fetch {pack.pack} {subject.id}</span>
                  </p>
                ) : (
                  <PhotoTable
                    key={subject.id}
                    id={`stock-${pack.pack}-${subject.id}`}
                    note={<SubjectNote subject={subject} />}
                    photos={subject.photos}
                  />
                ),
              )}
            </section>
          ))}
          {view.offList.length > 0 ? (
            <section aria-labelledby="stock-off-list" className="ops-stock-pack">
              <h2 id="stock-off-list">Off the allowlist</h2>
              <PhotoTable
                id="stock-off-list-table"
                note="These rows name a pack or subject the atmosphere allowlist no longer carries. The CLI refuses to approve them."
                photos={view.offList}
              />
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
