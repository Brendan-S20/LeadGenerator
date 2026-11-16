import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadRequestInbox } from "@/app/_lib/ops/request-inbox-read";
import { filterRows, inboxFilterOf, type InboxFilter } from "@/app/_lib/ops/request-inbox";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { PageHead } from "@/app/control/ops/_components/page-head";
import { InboxFilters, INBOX_CSS, LedgerNote, RequestsInbox, TRIAGE_RESULT } from "./inbox-view";

/**
 * /ops/requests, the Requests inbox (issue #170; was /ops/intake, issue #169).
 * One list for every "Request your site" submission (/start, ADR-0032) and
 * every interest submission from the retired landing form, open ones first,
 * each with its status, assignee, due time, next step and whether it matches
 * a business we already hold.
 *
 * Research, Create business record, Link to existing business and Close (with
 * a reason) post to `/ops/intake/act` for a write-capable named session; a
 * read-only session sees the same list with no forms. Triage is read back from
 * the operator ledger (ADR-0065). Every field is what the requester typed,
 * unconfirmed until an operator checks it (ADR-0003, INV-9), and nothing here
 * mails anyone: a request is consent to be answered about that request only.
 * An Other business request is marked for manual review and is never built
 * from.
 */
export default async function OpsRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ create?: string | string[]; triage?: string | string[]; filter?: string | string[] }>;
}) {
  await requireOperator();
  const now = new Date();
  const view = await loadRequestInbox(now);
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const q = await searchParams;
  const refused = typeof q.create === "string" && Object.hasOwn(CREATE_REFUSED, q.create) ? CREATE_REFUSED[q.create] : undefined;
  const triage = typeof q.triage === "string" && Object.hasOwn(TRIAGE_RESULT, q.triage) ? TRIAGE_RESULT[q.triage] : undefined;
  const filter = inboxFilterOf(typeof q.filter === "string" ? q.filter : undefined);
  const counts = Object.fromEntries((["open", "done", "closed", "all"] as const).map((f) => [f, filterRows(view.rows, f).length])) as Record<InboxFilter, number>;
  const rows = filterRows(view.rows, filter);

  return (
    <main>
      <style>{INBOX_CSS}</style>
      <PageHead
        current="/ops/requests"
        title="Requests"
        purpose="Every request to build a site, open ones first. Research it, then create its business record, link it to one we hold, or close it with a reason."
        aside={
          <>
            <span className="ops-note">
              {counts.open} open of {counts.all}
            </span>
            <AccessNote write={csrf ? write : null} pageHasActions={true} />
          </>
        }
      />
      {refused ? (
        <p className="rq-banner bad" role="alert">
          {refused}
        </p>
      ) : null}
      {triage ? (
        <p className={`rq-banner${triage.bad ? " bad" : ""}`} role={triage.bad ? "alert" : "status"}>
          {triage.text}
        </p>
      ) : null}
      <LedgerNote state={view.ledger} />
      <InboxFilters current={filter} counts={counts} />
      <RequestsInbox rows={rows} write={csrf ? { csrf } : null} businesses={view.businesses} filter={filter} />
      <p className="ops-note" style={{ marginTop: 14 }}>
        A request is consent to be answered by email about that request only. Nothing here sends mail or builds a site by itself.
        Due is an internal reply target of one business day, not a promise made to the owner.{" "}
        {view.backend === "files" ? "Source: data/intake/ and data/interest/." : "Source: trade_intake_requests and interest_submissions."}
      </p>
    </main>
  );
}

/** What the operator reads when "Create business record" made nothing. */
const CREATE_REFUSED: Readonly<Record<string, string>> = {
  no_request: "No business record was made: that request is no longer in the list.",
  unreadable: "No business record was made: that request could not be read.",
  no_slug: "No business record was made: no free address could be made from the business name. Use the CLI import with a slug you choose.",
  no_pack: "No business record was made: that request names no industry pack (an Other business request, or a trade we no longer offer), so nothing was built. Nothing was written.",
};
