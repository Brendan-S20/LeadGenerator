import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadStockLibraryForOps, type StockSubjectView } from "@/app/_lib/ops/stock";
import { stockAttestation } from "@/app/_lib/media/stock-record";
import type { StockPhotoRow } from "@/app/_lib/media/stock-tables";
import type { PackId } from "@/lib/industry/packs";
import { Fragment, type ReactNode } from "react";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";
import { auditFailedBanner } from "@/app/control/ops/uploads/banners";
import { BYTES_RETRY_LINE, bytesBanner, takedownBanner } from "@/app/control/ops/stock/banners";

/**
 * /ops/media (was /ops/stock; issue #169). The stock library. ADR-0020 decision 3, ADR-0022 decision 6a,
 * INV-29 bounds 6 and 7, INV-28 clause 5 amendment.
 *
 * Read for everyone signed in. A write-capable named operator (a session minted
 * by name plus that operator's own passphrase, not the shared `OPS_TOKEN`) also
 * gets the review controls: approve a pending photo with the affirmed bound-3
 * attestation, reject a pending photo, withdraw an approved one, each through
 * `POST /ops/stock/act` (`act/route.ts`), which asserts write capability first
 * and is CSRF protected. A read-only session (the shared passphrase) sees the
 * same read-only view it always has: no forms, no buttons, and the write handler
 * refuses it regardless (mutation-proven in `act/route.test.ts`).
 *
 * The console replaces the review verbs of `npm run stock`; the same review logic
 * runs and the same attestation is recorded on the row, shown here verbatim.
 */

const STATUS_DOT: Readonly<Record<StockPhotoRow["status"], string>> = {
  pending: "",
  approved: "ok",
  rejected: "bad",
  withdrawn: "bad",
};

/** Context for the write controls, or null for a read-only session. */
interface WriteControls {
  readonly csrf: string;
  readonly operator: string;
}

/** Additions local to this page: the provider link, pack spacing, and the write controls. */
const STOCK_CSS = `
.ops-banner{border:1px solid var(--np-line);border-left:4px solid var(--np-danger);border-radius:var(--np-radius-s);padding:12px 14px;margin:0 0 20px;max-width:640px}
.ops-stock-provider{margin:0 0 16px}
.ops-stock-provider a{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);font-size:16px;font-weight:800;text-decoration:none}
.ops-stock-pack{margin:0 0 32px}
.ops-stock-pack h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-stock-pack .ops-scroll{margin-bottom:20px}
.ops-act{display:flex;flex-direction:column;gap:8px;white-space:normal}
.ops-act .ops-attest{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.5}
.ops-act .ops-attest input{margin-top:3px;flex:0 0 auto}
.ops-act button{align-self:flex-start;display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:2px solid var(--np-accent);
  border-radius:var(--np-radius-s);background:var(--np-accent);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer}
.np a.ops-danger{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:1px solid var(--np-danger);
  border-radius:var(--np-radius-s);color:var(--np-danger);font-size:13px;font-weight:700;text-decoration:none}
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

/**
 * The approve form for a pending photo, with the verbatim bound-3 attestation,
 * and the reject link. Drawn in a full-width row under the photo's row, not in
 * the Actions cell: a cell in a scrolling table clipped the attestation at the
 * right edge, and an operator must read all of it before ticking the box.
 */
function ReviewForm({ photo, pack, write }: { photo: StockPhotoRow; pack: PackId; write: WriteControls }) {
  return (
    <div className="ops-follow-body">
      <form action="/ops/stock/act" method="post" className="ops-act">
        <input type="hidden" name="action" value="approve" />
        <input type="hidden" name="id" value={photo.id} />
        <input type="hidden" name="csrf" value={write.csrf} />
        <label className="ops-attest">
          <input type="checkbox" name="attest" value="1" required />
          <span>{stockAttestation(pack, write.operator, photo.altText)}</span>
        </label>
        <button type="submit">Approve</button>
      </form>
      <p style={{ margin: "8px 0 0" }}>
        <a className="ops-danger" href={`/ops/stock/confirm?action=reject&id=${photo.id}`}>
          Reject
        </a>
      </p>
    </div>
  );
}

/** The per-photo Actions cell, only rendered when a write-capable operator is signed in. */
function ActionCell({ photo }: { photo: StockPhotoRow }) {
  if (photo.status === "pending") {
    return <span className="ops-none">approve or reject below</span>;
  }
  if (photo.status === "approved") {
    return (
      <a className="ops-danger" href={`/ops/stock/confirm?action=withdraw&id=${photo.id}`}>
        Withdraw
      </a>
    );
  }
  return <span className="ops-none">no action</span>;
}

/** Status, Pexels page, Photographer, Size, Licence, Retrieved, Reviewed, Library id, Actions. */
const COLUMNS_WITH_ACTIONS = 9;

function PhotoTable({
  id,
  note,
  photos,
  pack,
  write,
}: {
  id: string;
  note: ReactNode;
  photos: readonly StockPhotoRow[];
  pack: PackId | null;
  write: WriteControls | null;
}) {
  const showActions = write !== null && pack !== null;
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
            {showActions ? <th scope="col">Actions</th> : null}
          </tr>
        </thead>
        <tbody>
          {photos.map((photo) => (
            <Fragment key={photo.id}>
              <tr className={showActions && photo.status === "pending" ? "ops-lead" : undefined}>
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
                <td className="ops-mono ops-wrap">{when(photo.retrievedAt)}</td>
                <td className="ops-wrap">
                  {photo.reviewedBy ? (
                    <>
                      {photo.reviewedBy} <span className="ops-mono">{when(photo.reviewedAt)}</span>
                    </>
                  ) : (
                    <span className="ops-none">not yet</span>
                  )}
                </td>
                <td className="ops-mono">{photo.id}</td>
                {showActions ? (
                  <td>
                    <ActionCell photo={photo} />
                  </td>
                ) : null}
              </tr>
              {showActions && photo.status === "pending" ? (
                <tr>
                  <td className="ops-follow" colSpan={COLUMNS_WITH_ACTIONS}>
                    <ReviewForm photo={photo} pack={pack} write={write} />
                  </td>
                </tr>
              ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
    </TableRegion>
  );
}

/** `audit`, `bytes` and `id` from `stock-write.ts`'s redirect. */
type StockPageQuery = {
  audit?: string | string[];
  bytes?: string | string[];
  id?: string | string[];
  takedown?: string | string[];
  sites?: string | string[];
  open?: string | string[];
};

export default async function OpsStockPage({ searchParams }: { searchParams: Promise<StockPageQuery> }) {
  await requireOperator();
  // `stock-write.ts` redirects to /ops/stock, with `audit=failed` when the write
  // landed but its ops_audit row did not (`withAuditFlag`), and `bytes=kept`
  // when a reject landed and its stored bytes were not deleted.
  const q = await searchParams;
  const auditNote = auditFailedBanner(q.audit);
  const bytesNote = bytesBanner(q);
  const takedownNote = takedownBanner(q);
  const view = await loadStockLibraryForOps();
  const session = await currentWriteSession();
  const cookieValue = session ? await opsSessionCookieValue() : null;
  const csrf = session && cookieValue ? opsCsrfToken(cookieValue) : null;
  const write: WriteControls | null = session && csrf ? { csrf, operator: session.operator.displayName } : null;

  return (
    <main>
      <style>{STOCK_CSS}</style>
      <PageHead
        current="/ops/media"
        title="Stock library"
        purpose="Every stock photo by pack and subject, with the rule that applies before it is approved. Approve, reject or withdraw from the row."
        aside={
          view.state === "ready" ? (
            <span className="ops-note">
              {view.total} photo{view.total === 1 ? "" : "s"}: {view.counts.pending} pending, {view.counts.approved} approved,{" "}
              {view.counts.rejected} rejected, {view.counts.withdrawn} withdrawn
            </span>
          ) : null
        }
      />

      {bytesNote ? (
        <p className="ops-banner" role="alert">
          {bytesNote.text}
          {bytesNote.retryHref ? (
            <>
              {" "}
              <a href={bytesNote.retryHref}>{BYTES_RETRY_LINE}</a>
            </>
          ) : null}
        </p>
      ) : null}

      {takedownNote ? (
        <p className="ops-banner" role="status">
          {takedownNote}
        </p>
      ) : null}

      {auditNote ? (
        <p className="ops-banner" role="alert">
          {auditNote}
        </p>
      ) : null}

      <p className="ops-stock-provider">
        <a href={view.providerLink.url} rel="noreferrer">
          {view.providerLink.label}
        </a>
      </p>

      {write ? (
        <p className="ops-note">
          Signed in as <strong>{write.operator}</strong>. Approving records the bound-3 attestation shown on each pending
          photo, in your name, on its row. Open every photo on its Pexels page at full size before you approve it. Reject and
          withdraw ask you to confirm first.
        </p>
      ) : (
        <p className="ops-note">
          This session is read only. Sign in as a named operator to approve, reject or withdraw a photo. Every photo here came
          from Pexels by operator search; only approved photos are ever placed on a site.
        </p>
      )}

      {view.state === "files" ? (
        <p className="ops-empty">
          The stock library lives in the database only. This console is reading <span className="ops-mono">DATA_BACKEND=files</span>,
          so there is nothing to show here.
        </p>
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
                    pack={pack.pack}
                    write={write}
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
                note="These rows name a pack or subject the atmosphere allowlist no longer carries. The console and the CLI both refuse to approve them."
                photos={view.offList}
                pack={null}
                write={null}
              />
            </section>
          ) : null}
        </>
      )}
    </main>
  );
}
