import { requireOperator } from "@/app/_lib/ops/require-operator";
import { listTenantDomains } from "@/app/_lib/ops/domains";
import { TableRegion } from "../_components/table-region";

const FMT = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/Detroit" });

export default async function OpsDomainsPage() {
  await requireOperator();
  const rows = await listTenantDomains();

  return (
    <main>
      <div className="ops-head">
        <h1>Domains</h1>
        {rows ? (
          <span className="ops-note" style={{ margin: 0 }}>
            {rows.length} connected or pending
          </span>
        ) : null}
      </div>
      <p className="ops-note">Owner domains and what Vercel last reported. A domain serves only when it is verified and the site is live, published and paid in live mode.</p>
      {rows === null ? (
        <p className="ops-empty">Domains need the postgres backend.</p>
      ) : rows.length === 0 ? (
        <p className="ops-empty">No domains yet.</p>
      ) : (
        <TableRegion id="domains" note="Read only. An operator remove action needs an INV-28 amendment first (ADR-0030).">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Domain</th>
                <th scope="col">Status</th>
                <th scope="col">Last checked</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.slug}>
                  <td className="ops-wrap">
                    <a href={`/ops/prospects/${row.slug}`}>{row.slug}</a>
                  </td>
                  <td className="ops-wrap">{row.domain}</td>
                  <td>{row.status}</td>
                  <td className="ops-num">{row.lastCheckedAt ? FMT.format(new Date(row.lastCheckedAt)) : "never"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
