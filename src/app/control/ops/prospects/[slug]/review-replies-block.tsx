import { etStamp } from "@/app/_lib/ops/et-time";
import type { OpsReplyView } from "@/app/_lib/review-replies/ops";
import { TableRegion } from "../../_components/table-region";

/**
 * Issue #69: the tenant's review replies, read only. No form, no button, no
 * action: only the owner approves a reply. Synchronous, so a test renders it
 * with `renderToStaticMarkup`.
 */

/** Reply times in Eastern, the operator console's zone (#248). */
const stamp = etStamp;
const none = (text = "none") => <span className="ops-none">{text}</span>;

export function ReviewRepliesBlock({ view }: { view: OpsReplyView }) {
  return (
    <>
      <h2 className="np-h3 ops-sec">Review replies</h2>
      {view.kind === "off" ? (
        <p className="ops-empty">Off. REVIEW_REPLIES_LIVE is false, so nothing is drafted, read or posted.</p>
      ) : view.kind === "error" ? (
        <p className="ops-empty">
          <span className="ops-err">The review reply store could not be read.</span>
        </p>
      ) : (
        <>
          <dl className="ops-kv">
            <div>
              <dt>Owner consent (reviews)</dt>
              <dd>{view.consent ? `on since ${stamp(view.consent.grantedAt)}` : none("off")}</dd>
            </div>
            <div>
              <dt>Drafted</dt>
              <dd>{view.counts.drafted}</dd>
            </div>
            <div>
              <dt>Approved, not posted</dt>
              <dd>{view.counts.approved}</dd>
            </div>
            <div>
              <dt>Posted</dt>
              <dd>{view.counts.published}</dd>
            </div>
            <div>
              <dt>Skipped</dt>
              <dd>{view.counts.rejected}</dd>
            </div>
          </dl>
          {view.rows.length === 0 ? (
            <p className="ops-empty">No replies drafted for this tenant.</p>
          ) : (
            <TableRegion
              id="review-replies"
              note="Our reply rows, newest first. The review and the reviewer's name are not shown (INV-6). A posted row with no action_log id was posted but not recorded: no notice went."
            >
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Drafted</th>
                    <th scope="col">Status</th>
                    <th scope="col">Writer</th>
                    <th scope="col">Reply</th>
                    <th scope="col">Approved</th>
                    <th scope="col">Posted</th>
                    <th scope="col">action_log</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r) => (
                    <tr key={r.reviewId}>
                      <td className="ops-num">{stamp(r.createdAt)}</td>
                      <td className="ops-mono">{r.status}</td>
                      <td>{r.ownerEdited ? `${r.source}, owner edited` : r.source}</td>
                      <td className="ops-wrap" style={{ minWidth: "22em" }}>
                        {r.text}
                      </td>
                      <td className="ops-num">{r.approvedAt ? stamp(r.approvedAt) : none()}</td>
                      <td className="ops-num">{r.publishedAt ? stamp(r.publishedAt) : none()}</td>
                      <td className="ops-mono">
                        {r.actionLogId ?? (r.status === "published" ? <span className="ops-err">not recorded</span> : none())}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
        </>
      )}
    </>
  );
}
