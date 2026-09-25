import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadUploadsForOps, type PendingUploadsView } from "@/app/_lib/ops/uploads";
import { canThumbnailPending, thumbnailDeps } from "@/app/_lib/photos/thumbnail";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/uploads. Owner photos waiting for review, and the approved ones, read
 * only. ADR-0019 decision 6, INV-28 clause 5, INV-14 ruling 2026-09-25.
 *
 * What the operator needs to review: which tenant, which slot, the photo
 * itself, the stored master's size, when it arrived, and the media id the
 * CLI takes. Each thumbnail loads from `/ops/uploads/<slug>/<media id>`, a
 * route that checks the operator session itself and writes nothing. No write
 * control of any kind: approve, reject and the takedown are CLI verbs,
 * `npm run photo-link -- <slug> --approve|--reject|--withdraw <media id>
 * --operator "Your Name"`, never a button here.
 */

const UPLOADS_CSS = `
.ops-uploads-tenant{margin:0 0 28px}
.ops-uploads-tenant h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-uploads-section{margin:0 0 36px}
.ops-uploads-section>h2{font-size:20px;margin:0 0 10px}
.ops-thumb{display:block;width:120px;min-width:120px;height:90px;object-fit:cover;border-radius:4px;background:#e7ebe9}
.ops-thumb-none{display:flex;align-items:center;justify-content:center;width:120px;min-width:120px;height:90px;border-radius:4px;background:#e7ebe9;color:#576460;font-size:13px;line-height:1.3;white-space:normal;text-align:center;padding:0 8px;box-sizing:border-box}
`;

function when(iso: string): string {
  return iso.replace("T", " ").replace(/\.\d+Z$/, "Z");
}

function kb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

function UploadsTable({ view, status, thumbs }: { view: PendingUploadsView; status: "pending" | "approved"; thumbs: boolean }) {
  if (view.state === "not_wired") {
    return <p className="ops-empty">The database adapter does not carry the owner photo tables yet, so there is nothing to read.</p>;
  }
  if (view.tenants.length === 0) return <p className="ops-empty">No owner photos are {status}.</p>;
  return (
    <>
      {view.tenants.map((tenant) => (
        <section key={`${status}-${tenant.slug}`} aria-labelledby={`uploads-${status}-${tenant.slug}`} className="ops-uploads-tenant">
          <h2 id={`uploads-${status}-${tenant.slug}`}>{tenant.slug}</h2>
          <TableRegion
            id={`uploads-${status}-${tenant.slug}-table`}
            note={`${tenant.photos.length} ${status}. Masters are re-encoded JPEGs with no metadata, at most 2560 px.`}
          >
            <table className="ops-table">
              <thead>
                <tr>
                  <th scope="col">Photo</th>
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
                    <td>
                      {thumbs ? (
                        <img
                          className="ops-thumb"
                          src={`/ops/uploads/${tenant.slug}/${photo.mediaId}`}
                          alt={`${photo.slot} photo from ${tenant.slug}`}
                          width={120}
                          height={90}
                          loading="lazy"
                          decoding="async"
                        />
                      ) : (
                        <span className="ops-thumb-none">No preview yet</span>
                      )}
                    </td>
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
      ))}
    </>
  );
}

export default async function OpsUploadsPage() {
  await requireOperator();
  const [pending, approved] = await Promise.all([loadUploadsForOps("pending"), loadUploadsForOps("approved")]);
  let pendingThumbs = false;
  let approvedThumbs = false;
  try {
    const deps = await thumbnailDeps();
    approvedThumbs = deps !== null;
    pendingThumbs = deps !== null && canThumbnailPending(deps.bytes);
  } catch {
    // No owner store in this process: rows show, pictures do not.
  }

  return (
    <main>
      <style>{UPLOADS_CSS}</style>
      <div className="ops-head">
        <h1>Owner uploads</h1>
        {pending.state === "ready" ? (
          <span className="ops-note" style={{ margin: 0 }}>
            {pending.total} photo{pending.total === 1 ? "" : "s"} pending across {pending.tenants.length} tenant
            {pending.tenants.length === 1 ? "" : "s"}
          </span>
        ) : null}
      </div>

      <p className="ops-note">
        Photos owners sent through a photo link, each under its own site_photos consent grant. Only an approved photo renders. Review
        is a CLI act with your name on it:{" "}
        <span className="ops-mono">npm run photo-link -- &lt;slug&gt; --approve &lt;media id&gt; --operator &quot;Your Name&quot;</span>{" "}
        makes the variants and puts the photo on the site through the QA gate, and <span className="ops-mono">--reject</span> deletes
        the stored photo. To take an approved photo down on request, the one sanctioned way is{" "}
        <span className="ops-mono">--withdraw</span>, never by hand. Owner photos never leave this review: not into marketing,
        outbound, email, docs, fixtures or a model (INV-14 ruling, &quot;nowhere else&quot;).
      </p>

      <section aria-labelledby="uploads-pending" className="ops-uploads-section">
        <h2 id="uploads-pending">Waiting for review</h2>
        {pendingThumbs ? null : (
          <p className="ops-note">
            A pending photo has no variants until it is approved, so its preview needs the storage provider&apos;s read-only
            thumbnail of the master, which is not wired in this process yet.
          </p>
        )}
        <UploadsTable view={pending} status="pending" thumbs={pendingThumbs} />
      </section>

      <section aria-labelledby="uploads-approved" className="ops-uploads-section">
        <h2 id="uploads-approved">Approved</h2>
        <UploadsTable view={approved} status="approved" thumbs={approvedThumbs} />
      </section>
    </main>
  );
}
