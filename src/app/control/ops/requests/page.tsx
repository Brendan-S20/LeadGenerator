import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadIntakeView } from "@/app/_lib/ops/intake";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { IntakeList, INTAKE_LIST_CSS } from "@/app/control/ops/intake/intake-list";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";

/**
 * /ops/requests (was /ops/intake; issue #169). Requests from the /start form, newest first (ADR-0032).
 *
 * Each one is a build request: the facts a trade site is built from, as the
 * owner typed them. None of it is confirmed. Ops confirms each fact before it
 * reaches `business_facts` (ADR-0003, INV-9). This page sends nothing. Issue
 * #56: a write-capable named operator gets "Create prospect" on each request,
 * which copies the typed facts into a preview tenant, unconfirmed, through
 * `/ops/intake/act`; a read-only session sees no control.
 */
export default async function OpsIntakePage({ searchParams }: { searchParams: Promise<{ create?: string | string[] }> }) {
  await requireOperator();
  const { backend, rows } = await loadIntakeView();
  const write = await currentWriteSession();
  const cookieValue = write ? await opsSessionCookieValue() : null;
  const csrf = write && cookieValue ? opsCsrfToken(cookieValue) : null;
  const q = await searchParams;
  const refused = typeof q.create === "string" && Object.hasOwn(CREATE_REFUSED, q.create) ? CREATE_REFUSED[q.create] : undefined;

  return (
    <main>
      <style>{INTAKE_LIST_CSS}</style>
      <PageHead
        current="/ops/requests"
        title="Start requests"
        purpose="Every request from the public form, newest first. Create a prospect record to start work on one."
        aside={
          <span className="ops-note">
            {rows.length} request{rows.length === 1 ? "" : "s"}
          </span>
        }
      />
      <p className="ops-note">
        {backend === "files" ? (
          <>
            Source: <span className="ops-mono">data/intake/</span>, newest first.
          </>
        ) : (
          <>
            Source: the live database, <span className="ops-mono">trade_intake_requests</span>, newest first.
          </>
        )}{" "}
        Every field is unconfirmed until an operator checks it.
      </p>
      {refused ? (
        <p className="ops-err" role="alert">
          {refused}
        </p>
      ) : null}
      {rows.length === 0 ? <EmptyState title="No start requests yet." next="A request arrives here when someone submits the Request your site form on /start. Interest submissions from the old landing form are under Interest." /> : <IntakeList rows={rows} write={csrf ? { csrf } : null} />}
    </main>
  );
}

/** What the operator reads when "Create prospect" made nothing. */
const CREATE_REFUSED: Readonly<Record<string, string>> = {
  no_request: "No prospect was made: that request is no longer in the list.",
  unreadable: "No prospect was made: that request could not be read.",
  no_slug: "No prospect was made: no free address could be made from the business name. Use the CLI import with a slug you choose.",
  no_pack: "No prospect was made: that request's trade maps to no industry pack, so the site and its photo link could not be built for it. Nothing was written.",
};
