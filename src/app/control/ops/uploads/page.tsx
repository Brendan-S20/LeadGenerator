import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadPendingUploadsForOps } from "@/app/_lib/ops/uploads";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/uploads. Owner photos waiting for review, read only. ADR-0019
 * decision 6, INV-28 clause 5, INV-14 ruling 2026-09-25.
 *
 * What the operator needs before review exists: which tenant, which slot,
 * the stored master's size, when it arrived, and the media id the CLI takes.
 * No thumbnail (no gated route fits yet; slice B) and nothing that reaches
 * the bytes. No write control of any kind: review is a slice B CLI, and the
 * takedown is `npm run photo-link -- <slug> --withdraw`, never a button here.
 */

const UPLOADS_CSS = `
.ops-uploads-tenant{margin:0 0 28px}
.ops-uploads-tenant h2{font-size:18px;margin:0 0 6px;font-weight:800}
`;

function when(iso: string): string {
  return iso.replace("T", " ").replace(/\.\d+Z$/, "Z");
}

function kb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

export default async function OpsUploadsPage() {
  await requireOperator();
  const view = await loadPendingUploadsForOps();

  return (
    <main>
      <style>{UPLOADS_CSS}</style>
      <div className="ops-head">
        <h1>Owner uploads</h1>
        {view.state === "ready" ? (
          <span className="ops-note" style={{ margin: 0 }}>
            {view.total} photo{view.total === 1 ? "" : "s"} pending across {view.tenants.length} tenant
            {view.tenants.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      <p className="ops-note">
        Photos owners sent through a photo link, each under its own site_photos consent grant. Nothing here is on a site: only an
        approved photo renders, and review is not built yet (ADR-0019 slice B). To take a photo down on request, the one sanctioned
        way is <span className="ops-mono">npm run photo-link -- &lt;slug&gt; --withdraw &lt;media id&gt; --operator &quot;Your Name&quot;</span>,
        never by hand. Owner photos never leave this review: not into marketing, outbound, email, docs, fixtures or a model (INV-14
        ruling, &quot;nowhere else&quot;).
      </p>

      {view.state === "not_wired" ? (
        <p className="ops-empty">
          The database adapter does not carry the owner photo tables yet (the slice A join point), so there is nothing to read.
        </p>
      ) : view.tenants.length === 0 ? (
        <p className="ops-empty">No owner photos are waiting.</p>
      ) : (
        view.tenants.map((tenant) => (
          <section key={tenant.slug} aria-labelledby={`uploads-${tenant.slug}`} className="ops-uploads-tenant">
            <h2 id={`uploads-${tenant.slug}`}>{tenant.slug}</h2>
            <TableRegion
              id={`uploads-${tenant.slug}-table`}
              note={`${tenant.photos.length} pending. Masters are re-encoded JPEGs with no metadata, at most 2560 px.`}
            >
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Slot</th>
                    <th scope="col" className="ops-num">
                      Size
                    </th>
                    <th scope="col" className="ops-num">
                      Stored
                    </th>
                    <th scope="col">Arrived</th>
                    <th scope="col">Media id</th>
                  </tr>
                </thead>
                <tbody>
                  {tenant.photos.map((photo) => (
                    <tr key={photo.mediaId}>
                      <td>{photo.slot}</td>
                      <td className="ops-num">
                        {photo.width} x {photo.height}
                      </td>
                      <td className="ops-num">{kb(photo.bytes)}</td>
                      <td className="ops-mono">{when(photo.createdAt)}</td>
                      <td className="ops-mono">{photo.mediaId}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          </section>
        ))
      )}
    </main>
  );
}
