import type { ReactElement } from "react";
import { CONNECT_STATUS_LABEL } from "@/app/_lib/shop/copy";
import type { OpsConnectView } from "@/app/_lib/shop/views";
import { CONNECT_STATUSES } from "@/lib/providers/db/stripe-connect";
import { TableRegion } from "../_components/table-region";
import { PageHead } from "@/app/control/ops/_components/page-head";

/**
 * /ops: connected Stripe accounts (issue #174). Read only, and pure so a test
 * can render it. Ops sees the account id, to find the business in the Stripe
 * Dashboard; the owner's page never does.
 */

const DAY = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const day = (d: Date | null) => (d ? DAY.format(d) : "");

const CSS = `
.shop-ops .shop-counts{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px;padding:0;list-style:none}
.shop-ops .shop-counts li{padding:6px 10px;border:1px solid var(--np-line);border-radius:var(--np-radius-s);font-weight:800}
.shop-ops .shop-sub{margin-top:4px;font-size:12px;color:var(--np-ink-muted)}
`;

export function ShopConnectOps({ view }: { view: OpsConnectView }): ReactElement {
  return (
    <main className="shop-ops">
      <style>{CSS}</style>
      <PageHead current="/ops/shop" title="Stripe Connect accounts" purpose="Connected Stripe accounts behind the shop, by status." />
      {view.kind === "off" ? (
        <p className="ops-note">Off. SHOP_ENABLED is not true, so nothing here is read and no owner sees a Connect button.</p>
      ) : view.kind === "unavailable" ? (
        <p className="ops-note">No store is wired for connected accounts yet (migration 0055 is not applied).</p>
      ) : (
        <>
          <ul className="shop-counts" aria-label="Accounts by status">
            {CONNECT_STATUSES.filter((s) => s !== "not_connected").map((s) => (
              <li key={s}>
                {CONNECT_STATUS_LABEL[s]}: {view.counts[s]}
              </li>
            ))}
          </ul>
          {view.rows.length === 0 ? (
            <p className="ops-empty">No business has connected Stripe yet.</p>
          ) : (
            <TableRegion id="shop-connect" note="Newest first. Test mode only in this phase. Status comes from Stripe's account.updated events and the owner's return from onboarding.">
              <table className="ops-table">
                <thead>
                  <tr>
                    <th scope="col">Tenant</th>
                    <th scope="col">Status</th>
                    <th scope="col">Account</th>
                    <th scope="col">Connected</th>
                    <th scope="col">Last status</th>
                  </tr>
                </thead>
                <tbody>
                  {view.rows.map((r) => (
                    <tr key={r.tenantSlug}>
                      <td className="ops-mono">{r.tenantSlug}</td>
                      <td>
                        {CONNECT_STATUS_LABEL[r.status]}
                        {r.disabledReason ? <div className="shop-sub">{r.disabledReason}</div> : null}
                        {r.disconnectedAt ? <div className="shop-sub">{day(r.disconnectedAt)}</div> : null}
                      </td>
                      <td className="ops-mono">
                        {r.accountId}
                        {r.livemode ? "" : <div className="shop-sub">test</div>}
                      </td>
                      <td>{day(r.connectedAt)}</td>
                      <td>{day(r.statusAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </TableRegion>
          )}
        </>
      )}
    </main>
  );
}
