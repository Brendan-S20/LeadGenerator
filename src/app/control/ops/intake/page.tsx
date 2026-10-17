import { requireOperator } from "@/app/_lib/ops/require-operator";
import { loadIntakeView } from "@/app/_lib/ops/intake";
import { IntakeList, INTAKE_LIST_CSS } from "./intake-list";

/**
 * /ops/intake. Requests from the /start form, newest first (ADR-0031).
 *
 * Each one is a build request: the facts a trade site is built from, as the
 * owner typed them. None of it is confirmed. Ops confirms each fact before it
 * reaches `business_facts` (ADR-0003, INV-9). This page reads; it sends
 * nothing and copies nothing into a prospect or tenant record.
 */
export default async function OpsIntakePage() {
  await requireOperator();
  const { backend, wired, rows } = await loadIntakeView();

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
        {!wired ? (
          <>
            No store in this mode: <span className="ops-mono">trade_intake_requests</span> (migration 0028) is not
            wired yet, so /start does not serve and nothing can arrive.
          </>
        ) : backend === "files" ? (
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
      {rows.length === 0 ? <p className="ops-empty">No start requests yet.</p> : <IntakeList rows={rows} />}
    </main>
  );
}
