import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadIntakeView } from "@/app/_lib/ops/intake";
import { currentWriteSession, opsSessionCookieValue } from "@/app/_lib/ops/write-session";
import { opsCsrfToken } from "@/app/_lib/ops/csrf";
import { IntakeList, INTAKE_LIST_CSS } from "./intake-list";

/**
 * /ops/intake. Requests from the /start form, newest first (ADR-0032).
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
      <div className="ops-head">
        <h1>Start requests</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} request{rows.length === 1 ? "" : "s"}
        </span>
      </div>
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
      {rows.length === 0 ? <p className="ops-empty">No start requests yet.</p> : <IntakeList rows={rows} write={csrf ? { csrf } : null} />}
    </main>
  );
}

/** What the operator reads when "Create prospect" made nothing. */
const CREATE_REFUSED: Readonly<Record<string, string>> = {
  no_request: "No prospect was made: that request is no longer in the list.",
  unreadable: "No prospect was made: that request could not be read.",
  no_slug: "No prospect was made: no free address could be made from the business name. Use the CLI import with a slug you choose.",
};
