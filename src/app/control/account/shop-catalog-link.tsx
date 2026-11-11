import type { ReactElement } from "react";
import { CATALOG_HEADING } from "@/app/_lib/shop/catalog-copy";

/**
 * The way into the product editor from /account (issue #175), and (issue
 * #177) into the delivery and tax settings and the orders. Renders nothing
 * while SHOP_ENABLED is off.
 */
export function ShopCatalogLink({ enabled }: { enabled: boolean }): ReactElement | null {
  if (!enabled) return null;
  return (
    <section className="np-card" id="products" aria-labelledby="products-h" style={{ margin: "24px 0" }}>
      <h2 className="np-h2" id="products-h" style={{ margin: "0 0 8px" }}>
        {CATALOG_HEADING}
      </h2>
      <p className="np-body">Add what you sell, with sizes, colors, photos and stock.</p>
      <p style={{ margin: "12px 0 0", display: "flex", flexWrap: "wrap", gap: "8px" }}>
        <a className="np-btn np-btn-ghost" href="/account/shop">
          Edit products
        </a>
        <a className="np-btn np-btn-ghost" href="/account/shop/settings">
          Delivery and tax
        </a>
        <a className="np-btn np-btn-ghost" href="/account/shop/orders">
          Orders
        </a>
      </p>
    </section>
  );
}
