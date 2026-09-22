import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOutbox } from "@/app/_lib/ops/outbox";
import { TableRegion } from "../_components/table-region";

/**
 * /ops/outbox. The dev outbox the fake transactional provider writes to.
 *
 * Bodies are collapsed rather than printed, and the reason is not tidiness: a
 * `magic_link` body carries a live sign-in link to a customer's account, so
 * the fewer places it renders by default the better. The whole console is
 * gated on that account of it.
 *
 * `<details>` rather than a toggle: zero client JavaScript, works with
 * JavaScript off, and keyboard accessible without anything being written for
 * it. That is the reason no page under /ops is a Client Component.
 */
export default async function OpsOutboxPage() {
  await requireOperator();
  const rows = listOutbox();

  return (
    <main>
      <div className="ops-head">
        <h1>Outbox</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {rows.length} message{rows.length === 1 ? "" : "s"}
        </span>
      </div>
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            Source: <span className="ops-mono">data/outbox/</span>.
          </p>
          <p className="ops-empty">No messages on disk.</p>
        </>
      ) : (
        <TableRegion
          id="outbox"
          note={
            <>
              Source: <span className="ops-mono">data/outbox/</span>, newest first. Nothing here was
              sent: the fake provider writes a file instead of making a call. Transactional
              templates only (INV-8); there is no cold outreach template in the union this reads and
              this console is not where one gets added. A magic_link body contains a live sign-in
              link, so open one only when you mean to.
            </>
          }
        >
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Sent</th>
                <th scope="col">Template</th>
                <th scope="col">To</th>
                <th scope="col">Marker</th>
                <th scope="col">Body</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.file}>
                  <td className="ops-mono">{row.sentAt.replace("T", " ").replace(/\.\d+Z$/, "Z")}</td>
                  <td>{row.error ? <span className="ops-err">unreadable</span> : row.template}</td>
                  <td className="ops-wrap">{row.to}</td>
                  <td className={row.marker === "TEST" ? "ops-test" : "ops-none"}>{row.marker}</td>
                  <td className="ops-wrap">
                    {row.error ? (
                      <span className="ops-err">{row.error}</span>
                    ) : (
                      <details className="ops-body">
                        <summary>{row.file}</summary>
                        <pre>{row.body}</pre>
                      </details>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
