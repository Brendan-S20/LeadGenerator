import { requireOperator } from "@/app/_lib/ops/require-operator";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { loadUploadsForOps, type PendingUploadsView } from "@/app/_lib/ops/uploads";
import { canThumbnailPending, thumbnailDeps } from "@/app/_lib/photos/thumbnail";
import { Fragment } from "react";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";
import { approveBanner, auditFailedBanner, withdrawBanner } from "@/app/control/ops/uploads/banners";

/**
 * /ops/uploads. Owner photos waiting for review, and the approved ones, with the
 * write controls a named operator uses to act on them. ADR-0019 decision 6,
 * ADR-0022 decision 6b, INV-28 clause 5 amendment, INV-14 ruling 2026-09-25.
 *
 * Read for everyone signed in. A write-capable named operator (a session minted
 * by name plus that operator's own passphrase, not the shared `OPS_TOKEN`) also
 * gets the controls: approve a pending photo (an explicit confirm, because the
 * promote puts it live), reject a pending photo (a confirm page), withdraw an
 * approved one (a typed-slug confirm page, because it is a write on the
 * customer's own live site), and mint an upload link, each through
 * `POST /ops/uploads/act` (`act/route.ts`), which asserts write capability first
 * and is CSRF protected. A read-only session (the shared passphrase) sees the
 * same read-only view it always has: no forms, no buttons, and the write handler
 * refuses it regardless (mutation-proven in `act/route.test.ts`).
 *
 * The console replaces `npm run photo-link`'s verbs; the same review, promote and
 * mint logic runs, unchanged, and the same action_log row on the site_photos
 * grant is written by the promote, plus one ops_audit row naming the operator.
 */

/** Context for the write controls, or null for a read-only session. */
interface WriteControls {
  readonly csrf: string;
  readonly operator: string;
}

const MINT_MESSAGE: Readonly<Record<string, string>> = {
  sent: "An upload link was minted and emailed to the tenant's account address.",
  not_sent: "A link was minted but the email did not send. Revoke or re-mint it (the link is live).",
  no_email_sender: "No link was minted: against the database a link is only emailed, and no transactional sender is configured.",
  unknown_tenant: "No link was minted: no tenant has that slug.",
  unclaimed: "No link was minted: that tenant is not claimed. A photo link is minted only for a claimed tenant.",
  canceled: "No link was minted: that tenant is canceled.",
  no_pack: "No link was minted: that tenant has no industry pack yet. Generate the site first.",
  failed: "No link was minted: the mint could not run.",
};

const PHOTO_MESSAGE: Readonly<Record<string, string>> = {
  not_wired: "Nothing was changed: the owner photo store is not wired in this process.",
  failed: "The action stopped with an error before it finished. Check the photo's status below; the operator audit row records what was done.",
};

const UPLOADS_CSS = `
.ops-uploads-tenant{margin:0 0 28px}
.ops-uploads-tenant h2{font-size:18px;margin:0 0 6px;font-weight:800}
.ops-uploads-section{margin:0 0 36px}
.ops-uploads-section>h2{font-size:20px;margin:0 0 10px}
.ops-thumb{display:block;width:120px;min-width:120px;height:90px;object-fit:cover;border-radius:4px;background:#e7ebe9}
.ops-thumb-none{display:flex;align-items:center;justify-content:center;width:120px;min-width:120px;height:90px;border-radius:4px;background:#e7ebe9;color:#576460;font-size:13px;line-height:1.3;white-space:normal;text-align:center;padding:0 8px;box-sizing:border-box}
.ops-mint{border:1px solid var(--np-line);border-radius:var(--np-radius-m);padding:16px 18px;margin:0 0 28px;max-width:560px}
.ops-mint h2{font-size:16px;margin:0 0 8px;font-weight:800}
.ops-mint .ops-mint-row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
.ops-mint input[type=text]{flex:1 1 220px;min-height:44px;padding:0 12px;box-sizing:border-box;border:2px solid var(--np-line);border-radius:var(--np-radius-s);font:inherit}
.ops-mint button{display:inline-flex;align-items:center;min-height:44px;padding:0 16px;border:2px solid var(--np-ink);border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-act{display:flex;flex-direction:column;gap:8px;white-space:normal}
.ops-act .ops-confirm-check{display:flex;gap:8px;align-items:flex-start;font-size:13px;line-height:1.5}
.ops-act .ops-confirm-check input{margin-top:3px;flex:0 0 auto}
.ops-act button{align-self:flex-start;display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:2px solid var(--np-accent);border-radius:var(--np-radius-s);background:var(--np-accent);color:#fff;font:inherit;font-size:13px;font-weight:800;cursor:pointer}
.np a.ops-danger{display:inline-flex;align-items:center;min-height:36px;padding:0 14px;border:1px solid var(--np-danger);border-radius:var(--np-radius-s);color:var(--np-danger);font-size:13px;font-weight:700;text-decoration:none}
.ops-banner{border:1px solid var(--np-line);border-left:4px solid var(--np-accent);border-radius:var(--np-radius-s);padding:12px 14px;margin:0 0 20px;max-width:640px}
.ops-banner.ops-banner-audit{border-left-color:var(--np-danger)}
`;

function when(iso: string): string {
  return iso.replace("T", " ").replace(/\.\d+Z$/, "Z");
}

function kb(bytes: number): string {
  return `${Math.round(bytes / 1024)} KB`;
}

/**
 * The approve form for a pending photo, with its explicit confirm line, and the
 * reject link. Drawn in a full-width follow row under the photo's row (the
 * shared `ops-follow` pattern from /ops/stock), not in the Actions cell: a cell
 * in a scrolling table put the confirm line past the right edge at 390, and an
 * operator must read all of it before ticking the box.
 */
function ApproveForm({ slug, mediaId, write }: { slug: string; mediaId: string; write: WriteControls }) {
  return (
    <div className="ops-follow-body">
      <form action="/ops/uploads/act" method="post" className="ops-act">
        <input type="hidden" name="action" value="approve" />
        <input type="hidden" name="slug" value={slug} />
        <input type="hidden" name="id" value={mediaId} />
        <input type="hidden" name="csrf" value={write.csrf} />
        <label className="ops-confirm-check">
          <input type="checkbox" name="confirm" value="1" required />
          <span>I have opened this photo at full size and confirm it goes live on {slug}&apos;s site.</span>
        </label>
        <button type="submit">Approve and publish</button>
      </form>
      <p style={{ margin: "8px 0 0" }}>
        <a className="ops-danger" href={`/ops/uploads/confirm?action=reject&slug=${slug}&id=${mediaId}`}>
          Reject
        </a>
      </p>
    </div>
  );
}

/** The per-photo Actions cell, only rendered when a write-capable operator is signed in. */
function ActionCell({ slug, mediaId, status }: { slug: string; mediaId: string; status: "pending" | "approved" }) {
  if (status === "pending") {
    return <span className="ops-none">approve or reject below</span>;
  }
  return (
    <a className="ops-danger" href={`/ops/uploads/confirm?action=withdraw&slug=${slug}&id=${mediaId}`}>
      Withdraw
    </a>
  );
}

/** Photo, Slot, Size, Stored, Arrived, Media id, Actions. */
const COLUMNS_WITH_ACTIONS = 7;

function UploadsTable({ view, status, thumbs, write }: { view: PendingUploadsView; status: "pending" | "approved"; thumbs: boolean; write: WriteControls | null }) {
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
                  {write ? <th scope="col">Actions</th> : null}
                </tr>
              </thead>
              <tbody>
                {tenant.photos.map((photo) => (
                  <Fragment key={photo.mediaId}>
                    <tr className={write && status === "pending" ? "ops-lead" : undefined}>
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
                      {write ? (
                        <td>
                          <ActionCell slug={tenant.slug} mediaId={photo.mediaId} status={status} />
                        </td>
                      ) : null}
                    </tr>
                    {write && status === "pending" ? (
                      <tr>
                        <td className="ops-follow" colSpan={COLUMNS_WITH_ACTIONS}>
                          <ApproveForm slug={tenant.slug} mediaId={photo.mediaId} write={write} />
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                ))}
              </tbody>
            </table>
          </TableRegion>
        </section>
      ))}
    </>
  );
}

export default async function OpsUploadsPage({
  searchParams,
}: {
  searchParams: Promise<{ mint?: string; photo?: string; approve?: string; withdraw?: string; audit?: string | string[] }>;
}) {
  await requireOperator();
  const q = await searchParams;
  const mintNote = typeof q.mint === "string" ? MINT_MESSAGE[q.mint] ?? null : null;
  const photoNote = typeof q.photo === "string" ? PHOTO_MESSAGE[q.photo] ?? null : null;
  // What an approve or withdraw actually did, from the promote's outcome
  // (`applyPhotoWrite`), so a recorded approval that is not on the site never
  // reads as success.
  const approveNote = approveBanner(q.approve);
  const withdrawNote = withdrawBanner(q.withdraw);
  // The write landed but its ops_audit row did not (`withAuditFlag`). Shown
  // after the outcome banner, never instead of it.
  const auditNote = auditFailedBanner(q.audit);

  const [pending, approved] = await Promise.all([loadUploadsForOps("pending"), loadUploadsForOps("approved")]);
  const session = await currentWriteSession();
  const cookieValue = session ? await opsSessionCookieValue() : null;
  const csrf = session && cookieValue ? opsCsrfToken(cookieValue) : null;
  const write: WriteControls | null = session && csrf ? { csrf, operator: session.operator.displayName } : null;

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
      <PageHead
        current="/ops/media/uploads"
        title="Owner uploads"
        purpose="Photos owners uploaded for their own sites, pending first. Approve puts one on the site; withdraw takes one down."
        aside={
          pending.state === "ready" ? (
            <span className="ops-note">
              {pending.total} photo{pending.total === 1 ? "" : "s"} pending across {pending.tenants.length} tenant
              {pending.tenants.length === 1 ? "" : "s"}
            </span>
          ) : null
        }
      />

      {mintNote ? <p className="ops-banner">{mintNote}</p> : null}
      {photoNote ? <p className="ops-banner">{photoNote}</p> : null}
      {approveNote ? (
        <p className="ops-banner" role="status">
          {approveNote}
        </p>
      ) : null}
      {withdrawNote ? (
        <p className="ops-banner" role="status">
          {withdrawNote}
        </p>
      ) : null}
      {auditNote ? (
        <p className="ops-banner ops-banner-audit" role="alert">
          {auditNote}
        </p>
      ) : null}

      {write ? (
        <>
          <p className="ops-note">
            Signed in as <strong>{write.operator}</strong>. Approving a pending photo runs the re-dress and promote through the QA
            gate and puts it live; rejecting deletes the stored photo; withdrawing takes an approved photo off the live site and
            asks you to type the tenant slug first. Every action records your name.
          </p>
          <section className="ops-mint" aria-labelledby="mint-heading">
            <h2 id="mint-heading">Mint an upload link</h2>
            <p className="ops-note" style={{ margin: "0 0 10px" }}>
              For a claimed tenant. The link is emailed to the account address, never shown here. Against the database it is
              refused unless a transactional sender is configured.
            </p>
            <form action="/ops/uploads/act" method="post" className="ops-mint-row">
              <input type="hidden" name="action" value="mint" />
              <input type="hidden" name="csrf" value={write.csrf} />
              <input type="text" name="slug" placeholder="tenant-slug" autoComplete="off" spellCheck={false} required aria-label="Tenant slug" />
              <button type="submit">Mint link</button>
            </form>
          </section>
        </>
      ) : (
        <p className="ops-note">
          This session is read only. Sign in as a named operator to approve, reject or withdraw a photo, or to mint an upload
          link. Owner photos never leave this review: not into marketing, outbound, email, docs, fixtures or a model (INV-14
          ruling, &quot;nowhere else&quot;).
        </p>
      )}

      <section aria-labelledby="uploads-pending" className="ops-uploads-section">
        <h2 id="uploads-pending">Waiting for review</h2>
        {pendingThumbs ? null : (
          <p className="ops-note">
            A pending photo has no variants until it is approved, so its preview needs the storage provider&apos;s read-only
            thumbnail of the master, which is not wired in this process yet.
          </p>
        )}
        <UploadsTable view={pending} status="pending" thumbs={pendingThumbs} write={write} />
      </section>

      <section aria-labelledby="uploads-approved" className="ops-uploads-section">
        <h2 id="uploads-approved">Approved</h2>
        <UploadsTable view={approved} status="approved" thumbs={approvedThumbs} write={write} />
      </section>
    </main>
  );
}
