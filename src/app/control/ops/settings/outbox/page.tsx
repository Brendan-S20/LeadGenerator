import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listOutbox } from "@/app/_lib/ops/outbox";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";

/**
 * /ops/settings/outbox (was /ops/outbox; issue #169). The dev outbox the fake transactional provider writes to.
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
      <PageHead
        current="/ops/settings/outbox"
        title="Outbox"
        purpose="Messages the development sender wrote to disk instead of sending. Empty on production, where a real sender is used."
        aside={
          <span className="ops-note">
            {rows.length} message{rows.length === 1 ? "" : "s"}
          </span>
        }
      />
      {rows.length === 0 ? (
        <>
          <p className="ops-note">
            Source: <span className="ops-mono">data/outbox/</span>.
          </p>
          <EmptyState title="No messages on disk." next="The development outbox fills only when the fake transactional sender runs locally. Delivery on production is reported under Service health." href="/ops/settings/health" label="Open service health" />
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
