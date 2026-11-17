import { Fragment, type ReactNode } from "react";
import type { CandidatesView, CrawlSummary, FieldGroup } from "@/app/_lib/ops/candidates";
import type { PreviewLink, ProspectRow } from "@/app/_lib/ops/prospects";
import { failureCauseLabel } from "@/app/_lib/sites/failure-cause";
import type { TenantExtras } from "@/app/_lib/ops/tenant-detail";
import { opsSiteMediaHref } from "@/app/_lib/ops/site-view";
import { etStamp } from "@/app/_lib/ops/et-time";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { TableRegion } from "../../_components/table-region";

/**
 * The detail page's sections. Synchronous components on purpose: the page
 * does every read before rendering, so these only lay out what the loader
 * already decided may be shown, and a test can render them with
 * `renderToStaticMarkup`.
 *
 * Nothing here renders a form, a button or an action. See `page.tsx`.
 */

export const SECTION_CSS = `
.ops-slug{font-size:18px;overflow-wrap:anywhere}
.ops-sec{margin:28px 0 10px}
.ops-kv{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px 16px;margin:0 0 8px;padding:14px;
  border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.ops-kv dt{font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted)}
.ops-kv dd{margin:2px 0 0;font-size:14px;font-weight:600;overflow-wrap:anywhere}
.ops-table th[scope=rowgroup]{background:var(--np-surface);position:static;border-bottom:none;font-size:12px;letter-spacing:0;text-transform:none;
  color:var(--np-ink);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.ops-table tbody + tbody{border-top:2px solid var(--np-line)}
.ops-photos{display:flex;flex-wrap:wrap;gap:14px;margin:0 0 8px;padding:0;list-style:none}
.ops-photo{width:180px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);overflow:hidden;background:var(--np-surface)}
.ops-photo img{display:block;width:100%;height:120px;object-fit:cover;background:var(--np-surface-alt)}
.ops-photo .ops-photo-gone{display:flex;align-items:center;justify-content:center;height:120px;padding:0 12px;text-align:center;
  font-size:13px;font-weight:600;color:var(--np-ink-muted);background:var(--np-surface-alt)}
.ops-photo .ops-photo-meta{padding:8px 10px;font-size:12px;line-height:1.4}
.ops-photo .ops-photo-meta .ops-mono{font-size:11px;word-break:break-all}
.ops-list{margin:0;padding-left:18px}
.ops-email-part{display:inline-block;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;vertical-align:bottom}
`;

export function ProspectSummary({ row }: { row: ProspectRow | null }) {
  return (
    <>
      <h2 className="np-h3 ops-sec">Prospect record</h2>
      {row === null ? (
        <p className="ops-empty">
          <SourceText line={currentOpsSourceLabels().prospectNoRecord} /> Candidates are not a prospect record;
          they become facts only through CONFIRM.
        </p>
      ) : (
        <>
          <dl className="ops-kv">
            <KV label="Business">{row.businessName ?? <span className="ops-err">unreadable</span>}</KV>
            <KV label="City">{row.city ?? none()}</KV>
            <KV label="Vertical">{row.vertical ?? none()}</KV>
            <KV label="Generation">
              {row.generation}
              {row.failure ? (
                <div className="ops-err">
                  {failureCauseLabel(row.failure.cause)} {row.failure.error}
                </div>
              ) : null}
            </KV>
            <KV label="Channel">{row.channel ?? none()}</KV>
            <KV label="Cost">{row.costUsd === null ? none() : `$${row.costUsd.toFixed(4)}`}</KV>
            <KV label="ms">{row.ms === null ? none() : row.ms}</KV>
            <KV label="Pages">{row.pageCount === null ? none() : row.pageCount}</KV>
            <KV label="QA">{row.qaPassed === null ? none() : row.qaPassed ? "pass" : <span className="ops-err">fail</span>}</KV>
            <KV label="Owner to-dos">
              {(row.ownerTodos ?? []).length === 0 ? (
                none()
              ) : (
                <ul className="ops-list">
                  {(row.ownerTodos ?? []).map((t) => (
                    <li key={t.field}>
                      {t.ask} <span className="ops-mono">({t.field})</span>: waived on the preview, blocks publish
                    </li>
                  ))}
                </ul>
              )}
            </KV>
            <KV label="Plan state (stored)">{row.subscriptionState}</KV>
            <KV label="Preview">
              <Preview link={row.previewLink} />
            </KV>
          </dl>
          {row.error ? <p className="ops-err">{row.error}</p> : null}
        </>
      )}
    </>
  );
}

export function CandidatesSection({ view }: { view: CandidatesView }) {
  if (view.status === "absent") {
    return (
      <>
        <h2 className="np-h3 ops-sec">Crawl candidates</h2>
        <p className="ops-empty">
          No <span className="ops-mono">candidates.json</span> for this slug. No crawl has written one.
        </p>
      </>
    );
  }

  if (view.status === "error") {
    return (
      <>
        <h2 className="np-h3 ops-sec">Crawl candidates</h2>
        <TableRegion id="candidates" note="candidates.json exists and did not pass the DISCOVER schema. The file is not shown.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">File</th>
                <th scope="col">Result</th>
                <th scope="col">Error</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="ops-mono">candidates.json</td>
                <td>
                  <span className="ops-state">
                    <span className="ops-dot bad" aria-hidden="true" />
                    unreadable
                  </span>
                </td>
                <td className="ops-err ops-mono">{view.errorName}</td>
              </tr>
            </tbody>
          </table>
        </TableRegion>
      </>
    );
  }

  return (
    <>
      <h2 className="np-h3 ops-sec">Crawl candidates</h2>
      <TableRegion
        id="candidates"
        note={
          <>
            {view.candidateCount} candidate{view.candidateCount === 1 ? "" : "s"} across {view.found.length} field
            {view.found.length === 1 ? "" : "s"}, from <span className="ops-mono">candidates.json</span>. Own-site
            values, unconfirmed: nothing here renders on a site until CONFIRM. Source is the page path only; the
            crawled domain and full URLs are never shown (ruling 2026-09-23d).
          </>
        }
      >
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col">Value</th>
              <th scope="col">Method</th>
              <th scope="col">Source path</th>
              <th scope="col">Crawled</th>
              <th scope="col">Expires</th>
            </tr>
          </thead>
          {view.found.map((group) => (
            <FieldRows key={group.field} group={group} />
          ))}
        </table>
      </TableRegion>
      {view.missing.length > 0 ? (
        <p className="ops-note" style={{ marginTop: 10 }}>
          Not found by the crawl: <span className="ops-mono">{view.missing.join(", ")}</span>.
        </p>
      ) : null}
      <CrawlLogSection crawl={view.crawl} />
    </>
  );
}

function FieldRows({ group }: { group: FieldGroup }) {
  return (
    <tbody>
      {group.candidates.map((c, i) => (
        <tr key={`${group.field}-${i}`}>
          {i === 0 ? (
            <th scope="rowgroup" rowSpan={group.candidates.length}>
              {group.field}
            </th>
          ) : null}
          <td className="ops-wrap">{c.value}</td>
          <td className="ops-mono">{c.method}</td>
          <td className="ops-mono">{c.sourcePath}</td>
          <td className="ops-num">{day(c.crawledAt)}</td>
          <td className="ops-num">{day(c.expiresAt)}</td>
        </tr>
      ))}
    </tbody>
  );
}

function CrawlLogSection({ crawl }: { crawl: CrawlSummary }) {
  const showVia = crawl.pages.some((p) => p.discoveredVia !== null);
  return (
    <>
      <h2 className="np-h3 ops-sec">Crawl log</h2>
      <dl className="ops-kv">
        <KV label="Started">{stamp(crawl.startedAt)}</KV>
        <KV label="Duration">{`${(crawl.durationMs / 1000).toFixed(1)} s`}</KV>
        <KV label="Requests">{crawl.requests}</KV>
        <KV label="Bytes">{crawl.bytes.toLocaleString("en-US")}</KV>
        <KV label="Stopped by">{crawl.stoppedBy}</KV>
        <KV label="Refusals">{crawl.refusalTotal}</KV>
      </dl>
      <p className="ops-note">
        User agent: <span className="ops-mono">{crawl.userAgent}</span>
      </p>

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Pages
      </h3>
      {crawl.pages.length === 0 ? (
        <p className="ops-empty">The log records no pages.</p>
      ) : (
        <TableRegion id="pages" note="Every page request, in crawl order. Paths only.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Path</th>
                <th scope="col">Outcome</th>
                {showVia ? <th scope="col">Found via</th> : null}
                <th scope="col" className="ops-num">
                  Status
                </th>
                <th scope="col" className="ops-num">
                  Bytes
                </th>
                <th scope="col" className="ops-num">
                  ms
                </th>
              </tr>
            </thead>
            <tbody>
              {crawl.pages.map((p, i) => (
                <tr key={`${p.path}-${i}`}>
                  <td className="ops-mono ops-wrap">{p.path}</td>
                  <td>
                    <span className="ops-state">
                      <span className={`ops-dot ${p.outcome === "fetched" ? "ok" : p.outcome === "redirected" ? "" : "bad"}`} aria-hidden="true" />
                      {p.outcome}
                    </span>
                  </td>
                  {showVia ? <td className="ops-mono">{p.discoveredVia ?? "not recorded"}</td> : null}
                  <td className="ops-num">{p.status ?? "none"}</td>
                  <td className="ops-num">{p.bytes.toLocaleString("en-US")}</td>
                  <td className="ops-num">{Math.round(p.ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Robots decisions
      </h3>
      {crawl.robots.length === 0 ? (
        <p className="ops-empty">The log records no robots.txt decision.</p>
      ) : (
        <TableRegion id="robots" note="One row per host of the registered domain, by label.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Host</th>
                <th scope="col">State</th>
                <th scope="col" className="ops-num">
                  Status
                </th>
                <th scope="col" className="ops-num">
                  Crawl delay
                </th>
              </tr>
            </thead>
            <tbody>
              {crawl.robots.map((r, i) => (
                <tr key={`${r.hostLabel}-${i}`}>
                  <td>{r.hostLabel}</td>
                  <td className="ops-mono">{r.state}</td>
                  <td className="ops-num">{r.status ?? "none"}</td>
                  <td className="ops-num">{r.crawlDelaySeconds === undefined ? "none" : `${r.crawlDelaySeconds} s`}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "20px 0 8px" }}>
        Refusals by reason
      </h3>
      {crawl.refusals.length === 0 ? (
        <p className="ops-empty">No value was refused.</p>
      ) : (
        <TableRegion id="refusals" note="Counts by reason code. A refused value is never stored, so it is never shown.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Reason</th>
                <th scope="col" className="ops-num">
                  Count
                </th>
                <th scope="col">Fields</th>
              </tr>
            </thead>
            <tbody>
              {crawl.refusals.map((r) => (
                <tr key={r.reason}>
                  <td className="ops-mono">{r.reason}</td>
                  <td className="ops-num">{r.count}</td>
                  <td className="ops-mono ops-wrap">{r.fields.join(", ")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </>
  );
}

/**
 * The per-tenant extras: subscription, photos and the site_photos action log,
 * pulled together for one business. Read only; a photo thumbnail is a plain GET
 * to the operator-gated media route, and the action log is a table, not a
 * control (INV-28 clause 5).
 */
export function TenantExtrasSection({ slug, extras, publishing = null }: { slug: string; extras: TenantExtras; publishing?: ReactNode }) {
  return (
    <>
      {extras.practiceArea ? <PracticeAreaBlock view={extras.practiceArea} /> : null}
      <SubscriptionBlock extras={extras} />
      <PublishingBlock extras={extras} />
      {publishing}
      <PhotosBlock slug={slug} extras={extras} />
      <ActionLogBlock extras={extras} />
    </>
  );
}

/** Compliance kk31: the area by its approved label, and what its import recorded, names only. */
export function PracticeAreaBlock({ view }: { view: NonNullable<TenantExtras["practiceArea"]> }) {
  const a = view.audit;
  return (
    <>
      <h2 className="np-h3 ops-sec">Practice area</h2>
      <dl className="ops-kv">
        <KV label="Type of business">{view.label ?? none("not set")}</KV>
        {view.label === null ? null : a.kind === "recorded" ? (
          <>
            <KV label="Verified against">{a.source ?? <span className="ops-err">unrecognized source</span>}</KV>
            <KV label="Set by">{a.operator ?? none("operator not recorded")}</KV>
            <KV label="Set on">{day(a.at)}</KV>
          </>
        ) : (
          <KV label="Import record">
            {a.kind === "none" ? (
              <span className="ops-err">no import record for this value</span>
            ) : a.kind === "not_modeled" ? (
              none("not modeled in files mode")
            ) : (
              <span className="ops-err">the ops_audit row could not be read</span>
            )}
          </KV>
        )}
      </dl>
    </>
  );
}

export function SubscriptionBlock({ extras }: { extras: TenantExtras }) {
  const s = extras.subscription;
  return (
    <>
      <h2 className="np-h3 ops-sec">Subscription</h2>
      <dl className="ops-kv">
        <KV label="State">
          {s.state}
          {s.test ? <span className="ops-test"> TEST</span> : null}
        </KV>
        <KV label="Tier">{s.tierName ?? (s.tier ?? none())}</KV>
        <KV label="Price">{s.priceUsd === null ? none() : `$${s.priceUsd}/mo`}</KV>
        <KV label="Owner email">{s.ownerEmail ? <EmailText email={s.ownerEmail} /> : none()}</KV>
        <KV label="Claimed">{s.claimedAt ? day(s.claimedAt) : none()}</KV>
        <KV label="Started">{s.startedAt ? day(s.startedAt) : none()}</KV>
        <KV label="Period end">{s.currentPeriodEnd ? day(s.currentPeriodEnd) : none()}</KV>
        <KV label="Canceled">{s.canceledAt ? day(s.canceledAt) : none()}</KV>
        <KV label="First published">{s.publishedAt ? day(s.publishedAt) : none()}</KV>
      </dl>
    </>
  );
}

/** ADR-0034: status, the owner's last review, and the last publish row with a refusal's code and rule ids. */
export function PublishingBlock({ extras }: { extras: TenantExtras }) {
  const p = extras.publishing;
  if (!p) return null;
  return (
    <>
      <h2 className="np-h3 ops-sec">Publishing</h2>
      {p.kind === "unread" ? (
        <p className="ops-err">The publish record could not be read (0032 not applied, or a read failed).</p>
      ) : (
        <dl className="ops-kv">
          <KV label="Stored status">{p.status}</KV>
          <KV label="Public since">{p.status === "live" && p.publishedAt ? day(p.publishedAt) : none()}</KV>
          <KV label="Owner review">
            {p.review ? `${p.review.ownerEmail} (${p.review.accountId}), ${day(p.review.confirmedAt)}, version ${p.review.siteRef}` : none("not reviewed")}
          </KV>
          <KV label="Last publish row">
            {p.last ? (
              <>
                <span className={p.last.action === "refused" ? "ops-err" : undefined}>
                  {p.last.action}: {p.last.result}
                </span>{" "}
                by {p.last.actor}, {day(p.last.at)}
              </>
            ) : (
              none()
            )}
          </KV>
          {p.last && p.last.rules.length > 0 ? (
            <KV label="QA blockers">
              <span className="ops-mono">{p.last.rules.join(", ")}</span>
            </KV>
          ) : null}
        </dl>
      )}
    </>
  );
}

export function PhotosBlock({ slug, extras }: { slug: string; extras: TenantExtras }) {
  const hasOwner = extras.ownerPhotos.length > 0;
  const hasStock = extras.stockPhotos !== null && extras.stockPhotos.length > 0;
  return (
    <>
      <h2 className="np-h3 ops-sec">Photos</h2>
      <h3 className="ops-sec" style={{ fontSize: 15, margin: "12px 0 8px" }}>
        Owner uploads
      </h3>
      {hasOwner ? (
        <ul className="ops-photos">
          {extras.ownerPhotos.map((p) => (
            <li key={p.mediaId} className="ops-photo">
              {/* Issue #244: a withdrawn upload's bytes are removed and the media route refuses it, so its thumbnail is never requested. */}
              {p.reviewStatus === "withdrawn" ? (
                <div className="ops-photo-gone" data-photo="withdrawn">
                  Withdrawn, file removed
                </div>
              ) : (
                <img src={opsSiteMediaHref(slug, p.mediaId, "640.webp")} alt={p.altText} loading="lazy" width={180} height={120} />
              )}
              <div className="ops-photo-meta">
                <div>
                  {p.slot} · {p.reviewStatus}
                </div>
                <div className="ops-mono">{p.mediaId}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ops-empty">No owner photos for this tenant.</p>
      )}

      <h3 className="ops-sec" style={{ fontSize: 15, margin: "16px 0 8px" }}>
        Placed stock
      </h3>
      {extras.stockPhotos === null ? (
        <p className="ops-empty">The stock library is database only; no stock rows in files mode.</p>
      ) : hasStock ? (
        <ul className="ops-photos">
          {extras.stockPhotos.map((p) => (
            <li key={p.mediaId} className="ops-photo">
              <img src={opsSiteMediaHref(slug, p.mediaId, "640.webp")} alt={p.altText} loading="lazy" width={180} height={120} />
              <div className="ops-photo-meta">
                <div>{p.slot}</div>
                <div>{p.attribution ?? p.photographerName}</div>
                <div className="ops-mono">{p.mediaId}</div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ops-empty">No stock placed on this site.</p>
      )}
    </>
  );
}

export function ActionLogBlock({ extras }: { extras: TenantExtras }) {
  return (
    <>
      <h2 className="np-h3 ops-sec">Action log (site_photos)</h2>
      {extras.actions.length === 0 ? (
        <p className="ops-empty">No site_photos actions recorded for this tenant.</p>
      ) : (
        <TableRegion
          id="action-log"
          note="action_log rows of class site_photos, newest first. consent_grant_id is NOT NULL (INV-1); notified_at is INV-2's obligation."
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Performed</th>
                <th scope="col">Action</th>
                <th scope="col">Target</th>
                <th scope="col">Grant</th>
                <th scope="col">Notified</th>
              </tr>
            </thead>
            <tbody>
              {extras.actions.map((a) => (
                <tr key={a.id}>
                  <td className="ops-num">{stamp(a.performedAt)}</td>
                  <td className="ops-mono">{a.action}</td>
                  <td className="ops-mono ops-wrap">{a.target ?? none()}</td>
                  <td className="ops-mono">{a.consentGrantId}</td>
                  <td>
                    {a.notifiedAt ? (
                      day(a.notifiedAt)
                    ) : (
                      <span className="ops-err">not notified</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </>
  );
}

/**
 * Issue #244: an email address that wraps only after "@" or ".", never in the
 * middle of a name and never at a hyphen. Each part is one unbreakable box;
 * a part wider than the line on its own is cut with an ellipsis instead of
 * overflowing. The full address is the title, for hover.
 */
export function EmailText({ email }: { email: string }) {
  const parts = email.split(/(?<=[@.])/);
  return (
    <span className="ops-email" title={email}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 ? <wbr /> : null}
          <span className="ops-email-part">{part}</span>
        </Fragment>
      ))}
    </span>
  );
}

function KV({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function Preview({ link }: { link: PreviewLink }) {
  if (link.status === "no_secret") return <span className="ops-none">no PREVIEW_SHARE_SECRET</span>;
  if (link.status === "unmintable") return <span className="ops-err">{link.reason}</span>;
  return (
    <a className="ops-mono" href={link.url}>
      open
    </a>
  );
}

function none(text = "not recorded") {
  return <span className="ops-none">{text}</span>;
}

/** The date part of an ISO timestamp. */
function day(iso: string): string {
  return iso.slice(0, 10);
}

/** An instant in Eastern, the operator console's zone (#248): "Nov 16, 9:00 AM ET". */
function stamp(iso: string): string {
  return etStamp(iso);
}
