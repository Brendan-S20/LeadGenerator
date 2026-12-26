import type { IndexingReview } from "@/app/_lib/ops/indexing-review";
import type { IndexingListRow } from "@/app/_lib/ops/indexing-list";
import { opsSiteHref } from "@/app/_lib/ops/site-view";
import type { WriteControlsContext } from "../prospects/[slug]/generation-controls";
import { TableRegion } from "../_components/table-region";
import { REVOKE_MANUAL_STEPS } from "./copy";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * Issue #41, ADR-0055: Brendan's index approval screens. The list is every
 * site that is live or still approved; the detail is one site's exact pages,
 * QA gate result, the confirmed facts its LocalBusiness markup is built from,
 * and the approve and revoke forms (write-capable session only). Both forms
 * post to `/ops/publishing/act`; Approve takes the typed slug, Revoke is one
 * click. Approve is disabled while any QA blocker is open or the site is not
 * live, and drawn only for the configured approver (Brendan's operator,
 * `OPS_INDEX_APPROVER_ID`); every other write operator sees why and keeps
 * Revoke.
 */

export const INDEXING_CSS = `
.ops-idx{margin:12px 0 8px;padding:16px;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-idx h2{margin:0 0 6px;font-size:17px}
.ops-idx h3{margin:0 0 6px;font-size:15px}
.ops-idx .ops-idx-banner{margin:0 0 10px;font-weight:700;line-height:1.45}
.ops-idx .ops-idx-state{margin:0 0 12px;font-weight:700}
.ops-idx dl{display:grid;grid-template-columns:minmax(0,120px) minmax(0,1fr);gap:4px 12px;margin:0 0 12px;font-size:14px}
.ops-idx dt{font-weight:700}
.ops-idx dd{margin:0;overflow-wrap:anywhere}
.ops-idx ul{margin:0 0 12px;padding-left:20px;font-size:14px;line-height:1.5}
.ops-idx ol{margin:0 0 12px;padding-left:20px;font-size:14px;line-height:1.5}
.ops-idx code{font-size:12px;overflow-wrap:anywhere}
.ops-idx .ops-idx-forms{display:grid;grid-template-columns:minmax(0,1fr);gap:16px;margin-top:8px}
.ops-idx form{margin:0;padding:12px;border:1px solid var(--np-line);border-radius:var(--np-radius-s)}
.ops-idx label{display:block;font-weight:700;margin:0 0 4px}
.ops-idx input[type=text]{display:block;width:100%;max-width:340px;min-height:40px;padding:0 10px;border:1.5px solid var(--np-edge);border-radius:var(--np-radius-s);font:inherit}
.ops-idx button{display:inline-flex;align-items:center;min-height:40px;margin-top:10px;padding:0 16px;border:2px solid var(--np-ink);
  border-radius:var(--np-radius-s);background:var(--np-ink);color:#fff;font:inherit;font-weight:800;cursor:pointer}
.ops-idx button.ops-idx-danger{border-color:var(--np-danger);background:var(--np-danger)}
.ops-idx button:disabled{opacity:.4;cursor:not-allowed}
@media (min-width:1024px){.ops-idx .ops-idx-forms{grid-template-columns:repeat(2,minmax(0,1fr))}}
`;

const day = (iso: string) => iso.slice(0, 10);

export function approvalWord(row: Pick<IndexingListRow, "approval">): string {
  return row.approval.approvedAt === null ? "not approved" : `approved ${day(row.approval.approvedAt)}`;
}

export function IndexingList({ rows, unread }: { rows: readonly IndexingListRow[]; unread: boolean }) {
  return (
    <main>
      <PageHead
        current="/ops/indexing"
        title="Indexing"
        purpose="Which published sites may be indexed. Only a paying customer's site its owner approved; everything else stays noindex."
        aside={<span className="ops-note">{rows.filter((r) => r.listed).length} listed</span>}
      />
      <p className="ops-note">
        A published site sends index, follow only while the switch is on, the plan is paid and live-mode, and the owner approved
        the live version for search on /account. An operator approval here never lists a site. Everything else is noindex. A prospect (unclaimed) site is never indexed.
      </p>
      {unread ? (
        <p className="ops-err">The site list could not be read.</p>
      ) : rows.length === 0 ? (
        <p className="ops-empty">No live sites.</p>
      ) : (
        <TableRegion id="indexing" note="Live sites, and any site that still holds an approval.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Business</th>
                <th scope="col">Site</th>
                <th scope="col">Kind</th>
                <th scope="col">Indexing</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.slug}>
                  <td className="ops-mono">
                    <a href={`/ops/indexing/${r.slug}`}>{r.slug}</a>
                  </td>
                  <td>{r.status ?? <span className="ops-none">unread</span>}</td>
                  <td>{r.outreach ? "prospect" : "owned"}</td>
                  <td>{r.approval.approvedAt === null ? <span className="ops-none">not approved</span> : r.listed ? <strong>listed, {approvalWord(r)}</strong> : <>not listed, {approvalWord(r)}</>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}

const FACTS_REVIEW_TEXT: Readonly<Record<IndexingReview["factsReview"]["facts"], string>> = {
  confirmed: "confirmed by the owner",
  needs_rebuild: "the site is out of date with the facts",
  needs_owner: "not yet confirmed by an owner",
  held: "held: the owner reported a fact as wrong",
  unavailable: "could not be read",
  off: "the confirm step is off",
};

export const NOT_APPROVER_LINE = "Only Brendan's operator account can approve indexing (OPS_INDEX_APPROVER_ID). This session can revoke.";

export function IndexingDetail({
  review,
  write,
  banner,
  auditNote = null,
  approver = false,
}: {
  review: IndexingReview;
  write: WriteControlsContext | null;
  banner: string | null;
  auditNote?: string | null;
  /** Whether the signed-in operator is the configured approver. */
  approver?: boolean;
}) {
  const approved = review.approval.approvedAt !== null;
  const qa = review.qa;
  return (
    <main>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{review.slug}</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          <a href={`/ops/prospects/${review.slug}`}>Open the business</a>
        </span>
      </div>
      <section className="ops-idx" aria-label="Index approval">
        <style>{INDEXING_CSS}</style>
        {banner ? (
          <p className="ops-idx-banner" role="status">
            {banner}
          </p>
        ) : null}
        {auditNote ? (
          <p className="ops-gen-audit" role="alert">
            {auditNote}
          </p>
        ) : null}
        <h2>Indexing</h2>
        <p className="ops-idx-state">
          {approved ? `Approved ${day(review.approval.approvedAt as string)} by ${review.approval.approvedBy}.` : "Not approved."}{" "}
          The public host sends {review.indexable ? "index, follow" : "noindex, nofollow"}.
          {review.switchOn ? "" : " The listing switch is off, so no site is listed."}
          {approved && !review.approval.approvedBy?.startsWith("owner:") ? " An operator approval does not list a site. The owner approves on /account." : ""}
          {review.outreach && approved ? " A prospect site is never indexed." : ""}
        </p>
        <dl>
          <dt>Site</dt>
          <dd>{review.status ?? "unread"}</dd>
          <dt>Kind</dt>
          <dd>{review.outreach ? "prospect (unclaimed)" : "owned"}</dd>
          <dt>Paid plan</dt>
          <dd>{review.paying ? "active and paid" : "no active, paid live-mode plan"}</dd>
          <dt>Owner approval</dt>
          <dd>{review.ownerApproved ? "the live version is approved" : "the live version is not approved"}</dd>
          <dt>QA gate</dt>
          <dd>
            {qa === null ? "not run: no publishable site" : qa.passed ? "passed" : <span className="ops-err">blocked: {qa.rules.join(", ") || "see the prospect page"}</span>}
          </dd>
          <dt>Facts</dt>
          <dd>
            {FACTS_REVIEW_TEXT[review.factsReview.facts]}
            {review.factsReview.confirmedAt ? `, ${day(review.factsReview.confirmedAt)}` : ""}
          </dd>
        </dl>

        <h3>Pages that index</h3>
        {review.pages === null ? (
          <p className="ops-err">{review.pagesReason === "facts_changed" ? "The facts changed after the site was built." : "No stored site."}</p>
        ) : (
          <ul>
            {review.pages.map((p) => (
              <li key={p.path}>
                <a href={opsSiteHref(review.slug, p.path)}>{p.title}</a> <code>{p.path}</code>
              </li>
            ))}
          </ul>
        )}

        <h3>Facts in the LocalBusiness markup</h3>
        <p className="ops-note">Built from the confirmed facts on record and nothing else. Blank means the markup omits it.</p>
        {review.facts === null ? (
          <p className="ops-none">No site.</p>
        ) : (
          <dl>
            {review.facts.map((f) => (
              <div key={f.label} style={{ display: "contents" }}>
                <dt>{f.label}</dt>
                <dd>{f.value === "" ? <span className="ops-none">none</span> : f.value}</dd>
              </div>
            ))}
          </dl>
        )}

        <h3>History</h3>
        {review.events.length === 0 ? (
          <p className="ops-none">No approvals or revokes yet.</p>
        ) : (
          <ul>
            {review.events.map((e, i) => (
              <li key={`${e.at}-${i}`}>
                {day(e.at)}: {e.action} by <code>{e.actor}</code>
                {e.reason ? ` (${e.reason})` : ""}
                {e.paths.length > 0 ? `, ${e.paths.length} pages` : ""}
              </li>
            ))}
          </ul>
        )}

        {write === null ? (
          <p className="ops-note" style={{ margin: 0 }}>
            Sign in as a named operator to approve or revoke indexing. This session is read only.
          </p>
        ) : (
          <div className="ops-idx-forms">
            {approver ? (
              <form action="/ops/publishing/act" method="post">
                <h3>Approve indexing</h3>
                <p className="ops-note">
                  This lists nothing. It lifts an operator&apos;s own revoke, so the owner can approve the site on /account while the
                  switch is on. Disabled while the site is not
                  live, not paid for, not reviewed by its owner, already approved by its owner, or any QA blocker is open.
                </p>
                <input type="hidden" name="action" value="approve_indexing" />
                <input type="hidden" name="slug" value={review.slug} />
                <input type="hidden" name="csrf" value={write.csrf} />
                <label htmlFor="idx-typed">Type {review.slug} to confirm</label>
                <input id="idx-typed" type="text" name="typedSlug" autoComplete="off" spellCheck={false} required disabled={!review.canApprove} />
                <button type="submit" disabled={!review.canApprove}>
                  Approve indexing
                </button>
              </form>
            ) : (
              <div>
                <h3>Approve indexing</h3>
                <p className="ops-note" style={{ margin: 0 }}>
                  {NOT_APPROVER_LINE}
                </p>
              </div>
            )}
            <form action="/ops/publishing/act" method="post">
              <h3>Revoke indexing</h3>
              <p className="ops-note">One click. Every page is noindex on its next request. Then, by hand:</p>
              <ol>
                {REVOKE_MANUAL_STEPS.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
              <input type="hidden" name="action" value="revoke_indexing" />
              <input type="hidden" name="slug" value={review.slug} />
              <input type="hidden" name="csrf" value={write.csrf} />
              <button type="submit" className="ops-idx-danger" disabled={!approved}>
                Revoke indexing
              </button>
            </form>
          </div>
        )}
      </section>
    </main>
  );
}
