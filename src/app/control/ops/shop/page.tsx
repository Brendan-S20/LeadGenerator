import { requireOperator } from "@/app/_lib/ops/require-operator";
import { opsConnectView } from "@/app/_lib/shop/views";
import { appConnectStore } from "@/app/_lib/shop/wiring";
import { ShopConnectOps } from "./view";

/**
 * Stripe Connect accounts per tenant (issue #174), read only. Dark behind
 * SHOP_ENABLED: linked from the overview only while it is on, and with it
 * off this page reads nothing.
 */
export default async function OpsShopPage() {
  await requireOperator();
  const view = await opsConnectView({ store: appConnectStore() }).catch(() => ({ kind: "unavailable" as const }));
  return <ShopConnectOps view={view} />;
}
