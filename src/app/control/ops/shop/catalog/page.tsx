import { requireOperator } from "@/app/_lib/ops/require-operator";
import { appCatalogStore } from "@/app/_lib/shop/catalog-wiring";
import { shopEnabled } from "@/app/_lib/shop/flag";
import { TableRegion } from "../../_components/table-region";
import { PageHead } from "../../_components/page-head";

/**
 * /ops/shop/catalog: every tenant with a catalog, with counts (issue #175).
 * Dark behind SHOP_ENABLED: off, this reads nothing. A tenant with no
 * catalog yet is opened at /ops/shop/catalog/<slug>, linked from its
 * prospect page.
 */

export const dynamic = "force-dynamic";

export default async function OpsCatalogsPage() {
  await requireOperator();
  const enabled = shopEnabled();
  const store = enabled ? appCatalogStore() : null;
  const rows = store ? await store.summary().catch(() => null) : null;
  return (
    <main>
      <PageHead current="/ops/shop/catalog" title="Shop catalogs" purpose="Each tenant's products behind the shop. Open one to view or edit its products for the owner." />
      {!enabled ? (
        <p className="ops-note">Off. SHOP_ENABLED is not true, so nothing here is read and no owner sees the product editor.</p>
      ) : rows === null ? (
        <p className="ops-note">No store is wired for catalogs yet (migration 0056 is not applied).</p>
      ) : rows.length === 0 ? (
        <p className="ops-empty">No tenant has a product yet. Open a tenant from its prospect page to start one.</p>
      ) : (
        <TableRegion id="shop-catalogs" note="By tenant. Open one to view or edit its products for the owner.">
          <table className="ops-table">
            <thead>
              <tr>
                <th scope="col">Tenant</th>
                <th scope="col">Products</th>
                <th scope="col">Hidden</th>
                <th scope="col">Categories</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.tenantSlug}>
                  <td className="ops-mono">
                    <a href={`/ops/shop/catalog/${r.tenantSlug}`}>{r.tenantSlug}</a>
                  </td>
                  <td>{r.products}</td>
                  <td>{r.hidden}</td>
                  <td>{r.categories}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </TableRegion>
      )}
    </main>
  );
}
