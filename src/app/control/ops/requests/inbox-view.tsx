import type { ReactNode } from "react";
import { stateName } from "@/lib/geo/us-states";
import { OTHER_REQUEST_BADGE } from "@/app/_lib/ops/other-request";
import {
  CLOSE_REASON_LABEL,
  CLOSE_REASONS,
  DECLINE_REASON_LABEL,
  DECLINE_REASONS,
  isFinished,
  isOpen,
  MATCH_FIELD_LABEL,
  REQUEST_STATUS_LABEL,
  SOURCE_LABEL,
  type BusinessIndexEntry,
  type InboxFilter,
  type InboxRow,
  type TriageEvent,
} from "@/app/_lib/ops/request-inbox";
import type { LedgerReadState } from "@/app/_lib/ops/request-inbox-read";
import { Badge, EmptyState } from "@/app/control/ops/_components/page-head";
import { etStamp } from "@/app/_lib/ops/et-time";

/**
 * The Requests inbox (issue #170), pure so a test and the screenshot run
 * render it the way the page does. One list for /start requests and interest
 * submissions. At 1280 and up each request is one row under column headings
 * (received, business and contact, source, status, assignee, due, next step,
 * matches); under that it is a card with its labels, so the actions are
 * reached with no sideways scroll at 390.
 *
 * The actions post to `/ops/intake/act` (INV-28 clause 5's existing target)
 * and are drawn only for a write-capable named session. Create business
 * record is offered only on a /start request with a trade, so never on an
 * Other business request or an interest submission. Nothing here mails
 * anyone or builds anything by itself.
 */

export const INBOX_CSS = `
.rq-filter{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px;padding:0;list-style:none}
.rq-filter a{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:0 12px;border:1px solid var(--np-line);
  border-radius:var(--np-radius-s);background:var(--np-surface);font-size:13px;font-weight:700;text-decoration:none}
.rq-filter a[aria-current="page"]{background:var(--np-ink);color:var(--np-surface);border-color:var(--np-ink)}
.rq-filter .ops-count{font-variant-numeric:tabular-nums;font-weight:600}
.rq-banner{margin:0 0 14px;padding:10px 12px;border-left:4px solid var(--np-accent);background:var(--np-surface);font-weight:700;font-size:14px}
.rq-banner.bad{border-left-color:var(--np-danger)}
.rq-list{margin:0;padding:0;list-style:none;border:1px solid var(--np-line);border-radius:var(--np-radius-m);background:var(--np-surface)}
.rq-item{padding:14px;border-bottom:1px solid var(--np-line);scroll-margin-top:16px}
.rq-item:last-child{border-bottom:none}
.rq-item.overdue{box-shadow:inset 4px 0 0 var(--np-danger)}
.rq-item:target{background:var(--np-accent-tint)}
.rq-cols,.rq-row{display:grid;grid-template-columns:118px minmax(0,1.6fr) 120px 128px 104px 112px minmax(0,1.5fr) minmax(0,1.2fr);gap:8px 14px}
.rq-cols{padding:10px 14px;margin:0;border-bottom:1px solid var(--np-line);background:var(--np-surface-alt);
  font-size:11px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--np-ink-muted);border-radius:var(--np-radius-m) var(--np-radius-m) 0 0}
.rq-row{margin:0;font-size:13px;line-height:1.45}
.rq-row>div{min-width:0}
.rq-row dt{display:none}
.rq-row dd{margin:0;overflow-wrap:anywhere}
.rq-row .ops-badge{white-space:normal;height:auto;padding:3px 9px;line-height:1.3}
.rq-name{font-size:15px;font-weight:800;margin:0 0 2px}
.rq-contact{color:var(--np-ink-muted);font-size:12px}
.rq-other{margin:10px 0 0;padding:10px 12px;border:2px solid var(--np-ink);border-radius:var(--np-radius-s);background:var(--np-surface-alt);font-size:14px;line-height:1.5}
.rq-other strong{display:block;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted)}
.rq-other p{margin:2px 0 0}
.rq-late{color:var(--np-danger);font-weight:700}
.rq-match{display:block}
.rq-acts{display:flex;flex-wrap:wrap;gap:8px 10px;align-items:flex-end;margin:12px 0 0}
.rq-acts form{display:flex;flex-wrap:wrap;gap:6px;align-items:flex-end;margin:0}
.rq-acts label{display:flex;flex-direction:column;gap:2px;font-size:12px;font-weight:700;color:var(--np-ink-muted)}
.rq-acts select{min-height:34px;max-width:260px;padding:0 8px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);
  background:var(--np-surface);font:inherit;font-size:13px;color:var(--np-ink)}
.rq-more{margin:10px 0 0}
.rq-more summary{cursor:pointer;font-weight:700;font-size:13px}
.rq-fields{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:8px 18px;margin:10px 0 0;font-size:13px}
.rq-fields dt{font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted)}
.rq-fields dd{margin:2px 0 0;overflow-wrap:anywhere;white-space:pre-line}
.rq-history{margin:8px 0 0;padding-left:18px;font-size:13px;line-height:1.5}
@media (max-width:1180px){
  .rq-cols{display:none}
  .rq-row{grid-template-columns:repeat(2,minmax(0,1fr))}
  .rq-row .rq-who{grid-column:1/-1;order:-1}
  .rq-row .rq-next,.rq-row .rq-matches{grid-column:1/-1}
  .rq-row dt{display:block;font-size:11px;font-weight:700;letter-spacing:.04em;text-transform:uppercase;color:var(--np-ink-muted)}
}
`;

function when(iso: string | null): string {
  return iso ? etStamp(iso) : "not recorded";
}

function formatPhone(raw: string | null): string | null {
  if (!raw) return null;
  const d = raw.replace(/\D/g, "").replace(/^1(\d{10})$/, "$1");
  return d.length === 10 ? `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}` : raw;
}

const FILTERS: ReadonlyArray<{ value: InboxFilter; label: string }> = [
  { value: "open", label: "Open" },
  { value: "done", label: "Linked or created" },
  { value: "closed", label: "Closed or declined" },
  { value: "all", label: "All" },
];

export function InboxFilters({ current, counts }: { current: InboxFilter; counts: Readonly<Record<InboxFilter, number>> }) {
  return (
    <nav aria-label="Filter requests">
      <ul className="rq-filter">
        {FILTERS.map((f) => (
          <li key={f.value}>
            <a href={f.value === "open" ? "/ops/requests" : `/ops/requests?filter=${f.value}`} aria-current={f.value === current ? "page" : undefined}>
              {f.label}
              <span className="ops-count">{counts[f.value]}</span>
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}

export function LedgerNote({ state }: { state: LedgerReadState }) {
  if (state === "read") return null;
  return (
    <p className="rq-banner bad" role="status">
      {state === "unavailable"
        ? "Triage is not recorded on this backend (files mode has no operator ledger). Every request reads as New, and Research, Accept, Decline, Link and Close are not available here."
        : "The triage ledger could not be read, so every request reads as New. Nothing below says who has a request or whether it was closed."}
    </p>
  );
}

export function RequestsInbox({
  rows,
  write,
  businesses,
  filter,
}: {
  rows: readonly InboxRow[];
  write: { readonly csrf: string } | null;
  businesses: readonly BusinessIndexEntry[];
  filter: InboxFilter;
}) {
  if (rows.length === 0) {
    return filter === "open" ? (
      <EmptyState
        title="No open requests."
        next="A request arrives here when someone submits the Request your site form on /start. Linked, created and closed requests are under the other filters."
        href="/ops/requests?filter=all"
        label="Show every request"
      />
    ) : (
      <EmptyState title="No requests in this group." next="Pick another group above." href="/ops/requests" label="Show open requests" />
    );
  }
  return (
    <>
      <div className="rq-cols" aria-hidden="true">
        <span>Received</span>
        <span>Business and contact</span>
        <span>Source</span>
        <span>Status</span>
        <span>Assignee</span>
        <span>Due</span>
        <span>Next step</span>
        <span>Matches a business?</span>
      </div>
      <ol className="rq-list" aria-label="Requests">
        {rows.map((row) => (
          <RequestItem key={row.request.key} row={row} write={write} businesses={businesses} />
        ))}
      </ol>
    </>
  );
}

function Cell({ label, className, children }: { label: string; className?: string; children: ReactNode }) {
  return (
    <div className={className}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

export function anchorOf(row: InboxRow): string {
  return `req-${row.request.kind}-${row.request.id}`;
}

export function RequestItem({
  row,
  write,
  businesses,
  showActions = true,
}: {
  row: InboxRow;
  write: { readonly csrf: string } | null;
  businesses: readonly BusinessIndexEntry[];
  showActions?: boolean;
}) {
  const r = row.request;
  const t = row.triage;
  const other = r.trade.kind === "other" ? r.trade.description : null;
  const place = [r.city, r.state ? (stateName(r.state) ?? r.state) : null].filter(Boolean).join(", ");
  const name = r.unreadable ? "Unreadable request" : r.businessName || "No business name given";
  const nameOf = (slug: string) => businesses.find((b) => b.slug === slug)?.name ?? slug;
  return (
    <li id={anchorOf(row)} className={`rq-item${row.overdue ? " overdue" : ""}`} data-kind={r.kind} data-trade={r.trade.kind} data-status={t.status}>
      <dl className="rq-row">
        <Cell label="Received">{when(r.receivedAt)}</Cell>
        <Cell label="Business and contact" className="rq-who">
          <p className="rq-name">{name}</p>
          {r.unreadable ? null : (
            <span className="rq-contact">
              {[r.contactName, r.email, formatPhone(r.phone), place].filter(Boolean).join(" · ")}
            </span>
          )}
          {r.start?.isTest ? (
            <span style={{ display: "block", marginTop: 6 }}>
              <Badge tone="muted">Test</Badge>
            </span>
          ) : null}
          {other !== null ? (
            <span style={{ display: "block", marginTop: 6 }}>
              <Badge tone="ink">{OTHER_REQUEST_BADGE}</Badge>
            </span>
          ) : r.trade.kind === "trade" ? (
            <span className="rq-contact" style={{ display: "block" }}>
              {r.trade.label}
            </span>
          ) : null}
        </Cell>
        <Cell label="Source">{r.kind === "start" ? "Start form" : "Interest form"}</Cell>
        <Cell label="Status">
          <Badge tone={isFinished(t.status) ? "muted" : t.status === "new" ? "bad" : "ok"}>{REQUEST_STATUS_LABEL[t.status]}</Badge>
          {t.status === "closed" && t.closeReason ? <span className="rq-contact" style={{ display: "block" }}>{CLOSE_REASON_LABEL[t.closeReason]}</span> : null}
          {t.status === "declined" && t.declineReason ? <span className="rq-contact" style={{ display: "block" }}>{DECLINE_REASON_LABEL[t.declineReason]}</span> : null}
        </Cell>
        <Cell label="Assignee">{t.assignee ?? <span className="ops-none">Nobody yet</span>}</Cell>
        <Cell label="Due">
          {row.due === null ? (
            <span className="ops-none">{isOpen(t.status) ? "not recorded" : "Done"}</span>
          ) : row.overdue ? (
            <span className="rq-late">Late, {when(row.due)}</span>
          ) : (
            when(row.due)
          )}
        </Cell>
        <Cell label="Next step" className="rq-next">
          {row.nextStep}
          {t.slug ? (
            <span style={{ display: "block", marginTop: 4 }}>
              <a href={`/ops/prospects/${encodeURIComponent(t.slug)}`}>Open {nameOf(t.slug)}</a>
            </span>
          ) : null}
        </Cell>
        <Cell label="Matches a business?" className="rq-matches">
          {row.matches.length === 0 ? (
            <span className="ops-none">No match on name, phone or domain</span>
          ) : (
            row.matches.slice(0, 3).map((m) => (
              <span key={m.slug} className="rq-match">
                <a href={`/ops/prospects/${encodeURIComponent(m.slug)}`}>{m.name ?? m.slug}</a> ({m.on.map((f) => MATCH_FIELD_LABEL[f]).join(", ")})
              </span>
            ))
          )}
        </Cell>
      </dl>

      {other !== null ? (
        <div className="rq-other">
          <strong>What the business does, in the owner&apos;s words</strong>
          <p>{other}</p>
          <p className="rq-contact">No industry pack. Nothing is built, generated or charged from this request by itself.{row.canAccept ? " Accept or decline it, then reply by email: neither button emails the owner." : ""}</p>
        </div>
      ) : null}

      {showActions ? <Actions row={row} write={write} businesses={businesses} /> : null}

      <details className="rq-more">
        <summary>{r.kind === "start" ? "Everything they sent, history and diagnostics" : "History and diagnostics"}</summary>
        {r.start && !r.unreadable ? <StartFields row={row} /> : null}
        <History events={t.events} nameOf={nameOf} />
        <p className="ops-note" style={{ margin: "8px 0 0" }}>
          {SOURCE_LABEL[r.kind]}. Request key <span className="ops-mono">{r.key}</span>.
          {r.unreadable ? <span className="ops-err"> Could not be read: {r.unreadable}</span> : null}
        </p>
      </details>
    </li>
  );
}

function Actions({ row, write, businesses }: { row: InboxRow; write: { readonly csrf: string } | null; businesses: readonly BusinessIndexEntry[] }) {
  const r = row.request;
  const t = row.triage;
  if (!write || r.unreadable) return null;
  const hidden = (action: string) => (
    <>
      <input type="hidden" name="action" value={action} />
      <input type="hidden" name="request" value={r.key} />
      <input type="hidden" name="csrf" value={write.csrf} />
    </>
  );
  if (isFinished(t.status)) {
    return (
      <div className="rq-acts">
        <form action="/ops/intake/act" method="post">
          {hidden("request_reopen")}
          <button type="submit" className="ops-btn ops-btn-s">
            Reopen
          </button>
        </form>
      </div>
    );
  }
  if (!isOpen(t.status)) return null;
  const matched = new Set(row.matches.map((m) => m.slug));
  const options = [...row.matches.map((m) => ({ slug: m.slug, name: m.name })), ...businesses.filter((b) => !matched.has(b.slug))];
  return (
    <div className="rq-acts">
      {t.status === "new" ? (
        <form action="/ops/intake/act" method="post">
          {hidden("request_research")}
          <button type="submit" className="ops-btn ops-btn-s ops-btn-primary">
            Research
          </button>
        </form>
      ) : null}
      {row.canAccept ? (
        <form action="/ops/intake/act" method="post">
          {hidden("request_accept")}
          <button type="submit" className={`ops-btn ops-btn-s${t.status === "researching" ? " ops-btn-primary" : ""}`}>
            Accept
          </button>
        </form>
      ) : null}
      {row.canDecline ? (
        <form action="/ops/intake/act" method="post">
          {hidden("request_decline")}
          <label>
            Decline reason
            <select name="reason" defaultValue="" required>
              <option value="" disabled>
                Pick a reason
              </option>
              {DECLINE_REASONS.map((c) => (
                <option key={c} value={c}>
                  {DECLINE_REASON_LABEL[c]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="ops-btn ops-btn-s">
            Decline
          </button>
        </form>
      ) : null}
      {row.canCreate ? (
        <form action="/ops/intake/act" method="post">
          <input type="hidden" name="action" value="create_prospect" />
          <input type="hidden" name="request" value={r.id} />
          <input type="hidden" name="csrf" value={write.csrf} />
          <button type="submit" className={`ops-btn ops-btn-s${t.status === "researching" ? " ops-btn-primary" : ""}`}>
            Create business record
          </button>
        </form>
      ) : null}
      {options.length > 0 ? (
        <form action="/ops/intake/act" method="post">
          {hidden("request_link")}
          <label>
            Business
            <select name="slug" defaultValue={row.matches[0]?.slug ?? ""} required>
              <option value="" disabled>
                Pick a business
              </option>
              {options.map((o) => (
                <option key={o.slug} value={o.slug}>
                  {o.name ?? o.slug}
                  {matched.has(o.slug) ? " (match)" : ""}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="ops-btn ops-btn-s">
            Link to existing business
          </button>
        </form>
      ) : null}
      <form action="/ops/intake/act" method="post">
        {hidden("request_close")}
        <label>
          Reason
          <select name="reason" defaultValue="" required>
            <option value="" disabled>
              Pick a reason
            </option>
            {CLOSE_REASONS.map((c) => (
              <option key={c} value={c}>
                {CLOSE_REASON_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit" className="ops-btn ops-btn-s">
          Close
        </button>
      </form>
    </div>
  );
}

function StartFields({ row }: { row: InboxRow }) {
  const s = row.request.start;
  if (!s) return null;
  const list = (items: readonly string[]) => (items.length === 0 ? <span className="ops-none">none given</span> : items.join("\n"));
  return (
    <dl className="rq-fields">
      <div>
        <dt>Services</dt>
        <dd>{list(s.services)}</dd>
      </div>
      <div>
        <dt>Other towns</dt>
        <dd>{list(s.towns)}</dd>
      </div>
      <div>
        <dt>Hours they answer calls</dt>
        <dd>{s.hours ?? <span className="ops-none">not given</span>}</dd>
      </div>
      <div>
        <dt>Emergency calls</dt>
        <dd>{s.emergency === "yes" ? "Yes" : s.emergency === "no" ? "No" : <span className="ops-none">not asked</span>}</dd>
      </div>
      <div>
        <dt>License number</dt>
        <dd>{s.license ?? <span className="ops-none">not given</span>}</dd>
      </div>
      <div>
        <dt>Current website</dt>
        <dd>{s.website ?? <span className="ops-none">none</span>}</dd>
      </div>
      <div>
        <dt>Texts at the business phone</dt>
        <dd>{s.acceptsTexts ? "Yes" : "No"}</dd>
      </div>
      <div>
        <dt>Email consent</dt>
        <dd>{s.consentEmail ? "Agreed to email about this request only" : "No"}</dd>
      </div>
      <div style={{ gridColumn: "1/-1" }}>
        <dt>Their note</dt>
        <dd>{s.notes ?? <span className="ops-none">none</span>}</dd>
      </div>
    </dl>
  );
}

const ACTION_WORDS: Readonly<Record<TriageEvent["action"], string>> = {
  research: "Taken for research",
  accept: "Accepted, ready to build",
  decline: "Declined:",
  link: "Linked to",
  created: "Business record created:",
  close: "Closed:",
  reopen: "Reopened",
};

export function History({ events, nameOf }: { events: readonly TriageEvent[]; nameOf: (slug: string) => string }) {
  if (events.length === 0) return <p className="ops-note" style={{ margin: "8px 0 0" }}>No triage yet.</p>;
  return (
    <ol className="rq-history" aria-label="Request history">
      {events.map((e, i) => (
        <li key={i}>
          {when(e.at)}: {ACTION_WORDS[e.action]}
          {e.slug ? ` ${nameOf(e.slug)}` : ""}
          {e.reason ? ` ${CLOSE_REASON_LABEL[e.reason]}` : ""}
          {e.declineReason ? ` ${DECLINE_REASON_LABEL[e.declineReason]}` : ""}
          {e.by ? `, by ${e.by}` : ""}.
        </li>
      ))}
    </ol>
  );
}

/** What the operator reads after a triage act (`?triage=`). */
export const TRIAGE_RESULT: Readonly<Record<string, { text: string; bad: boolean }>> = {
  research: { text: "Taken. You are this request's assignee.", bad: false },
  link: { text: "Linked. The request now shows on the business record's Requests tab, with its history.", bad: false },
  close: { text: "Closed with the reason you picked. Reopen it from the Closed or declined filter if that was a mistake.", bad: false },
  accept: { text: "Accepted and marked ready to build. Nothing was sent: reply to the owner by email.", bad: false },
  decline: { text: "Declined with the reason you picked. Nothing was sent: reply to the owner by email. Reopen it if that was a mistake.", bad: false },
  not_other: { text: "Nothing recorded: only an Other business request that can be read is accepted or declined here.", bad: true },
  no_decline_reason: { text: "Nothing recorded: pick a reason to decline it.", bad: true },
  already_decided: { text: "Nothing recorded: this request was already decided, closed or linked. Its current state is below.", bad: true },
  still_declined: { text: "Nothing recorded: this request is declined, and it stays declined. Reopen it first, then close or link it.", bad: true },
  reopen: { text: "Reopened.", bad: false },
  no_request: { text: "Nothing recorded: that request is no longer in the list.", bad: true },
  no_business: { text: "Nothing recorded: pick a business we hold a record for.", bad: true },
  no_reason: { text: "Nothing recorded: pick a reason to close it.", bad: true },
  unavailable: { text: "Nothing recorded: the request list or its triage ledger could not be read.", bad: true },
  not_recorded: { text: "Nothing recorded: the ledger row did not land, so the request is unchanged. Try again.", bad: true },
};
