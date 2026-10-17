import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listInterest } from "@/app/_lib/ops/interest";
import { currentOpsSourceLabels } from "@/app/_lib/ops/source";
import { SourceText } from "@/app/_lib/ops/source-text";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/interest. Landing page form submissions, newest first.
 *
 * These are real names and real email addresses typed by people who asked for
 * a preview. Two rules travel with this page and neither is negotiable:
 * nothing here is mailed without the outbound stack and the CAN-SPAM
 * invariant (INV-8, and the standing ruling in STATE.md that mail to an
 * unsigned prospect is cold mail), and nothing here is copied into a prospect
 * record automatically. Both of those are a future sprint's grant. This page
 * reads.
 */
export default async function OpsInterestPage() {
  await requireOperator();
  const rows = await listInterest();
  const source = currentOpsSourceLabels();

  return (
    <main>
      <div className="ops-head">
        <h1>Interest</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} submission{rows.length === 1 ? "" : "s"}
        </span>
      </div>
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            <SourceText line={source.interestEmptySource} />
          </p>
          <p className="ops-empty">{source.interestEmpty}</p>
        </>
      ) : (
        <TableRegion
          id="interest"
          note={
            <>
              <SourceText line={source.interestSource} /> A submission is a request for a preview,
              not consent to be mailed anything else. Turning one into a prospect record is a manual
              operator step today.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Submitted</th>
                <th scope="col">Business</th>
                <th scope="col">Email</th>
                <th scope="col">City</th>
                <th scope="col">State</th>
                <th scope="col">{source.interestIdHeader}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.file}>
                  <td className="ops-mono">
                    {row.submittedAt ? row.submittedAt.replace("T", " ").replace(/\.\d+Z$/, "Z") : ""}
                  </td>
                  <td>{row.error ? <span className="ops-err">unreadable: {row.error}</span> : row.businessName}</td>
                  <td className="ops-wrap">{row.email}</td>
                  <td>{row.city ?? <span className="ops-none">not given</span>}</td>
                  <td>{row.state ?? <span className="ops-none">not given</span>}</td>
                  <td className="ops-mono">{row.file}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
