import { selectDataBackend } from "@/app/_lib/data-backend";
import { stripeGoodsCheckoutProvider, type GoodsCheckoutProvider } from "@/lib/providers/billing/stripe-goods-checkout";
import { memoryOrderStore, memorySettingsStore, type ShopOrderStore, type ShopSettingsStore } from "@/lib/providers/db/shop-orders";
import { postgresOrderStore, postgresSettingsStore } from "@/lib/providers/db/shop-orders-postgres";
import { appCatalogStore } from "./catalog-wiring";
import { shopEnabled } from "./flag";

/**
 * The settings and order stores for this process (issue #177). In postgres
 * mode they exist only while SHOP_ENABLED is on (tables: migration 0066);
 * otherwise null. The exceptions are the buyer scrub and the signed webhook
 * (`appStandingOrderStore`): retention and money do not stop with the shop.
 * Files mode gets one in-memory store per process, for local runs
 * only; its order store lowers stock on the same in-memory catalog. With no
 * store, the cart says checkout is not open, `/_checkout` refuses, and the
 * paid webhook answers 500 so Stripe keeps retrying until a store exists.
 */

const SETTINGS_KEY = Symbol.for("customerready.shop.settings");
const ORDERS_KEY = Symbol.for("customerready.shop.orders");
type Holder = { [SETTINGS_KEY]?: ShopSettingsStore; [ORDERS_KEY]?: ShopOrderStore };

let settingsDatabase: ShopSettingsStore | undefined;
let ordersDatabase: ShopOrderStore | undefined;
let settingsOverride: ShopSettingsStore | null | undefined;
let ordersOverride: ShopOrderStore | null | undefined;
let providerOverride: GoodsCheckoutProvider | null = null;

export function appSettingsStore(): ShopSettingsStore | null {
  if (settingsOverride !== undefined) return settingsOverride;
  if (selectDataBackend() === "postgres") return shopEnabled() ? (settingsDatabase ??= postgresSettingsStore()) : null;
  const holder = globalThis as Holder;
  holder[SETTINGS_KEY] ??= memorySettingsStore();
  return holder[SETTINGS_KEY];
}

export function appOrderStore(): ShopOrderStore | null {
  if (ordersOverride !== undefined) return ordersOverride;
  if (selectDataBackend() === "postgres") return shopEnabled() ? (ordersDatabase ??= postgresOrderStore()) : null;
  const catalog = appCatalogStore();
  if (!catalog) return null;
  const holder = globalThis as Holder;
  holder[ORDERS_KEY] ??= memoryOrderStore({ catalog });
  return holder[ORDERS_KEY];
}

/** For the buyer scrub and the signed webhook only: in postgres mode, the order store whatever SHOP_ENABLED says. */
export function appStandingOrderStore(): ShopOrderStore | null {
  if (ordersOverride === undefined && selectDataBackend() === "postgres") return (ordersDatabase ??= postgresOrderStore());
  return appOrderStore();
}

export function appGoodsCheckoutProvider(): GoodsCheckoutProvider {
  return providerOverride ?? stripeGoodsCheckoutProvider();
}

/** Test hooks. `undefined` restores the real store; null stands for "no store wired". */
export function setSettingsStoreForTests(store: ShopSettingsStore | null | undefined): void {
  settingsOverride = store;
}

export function setOrderStoreForTests(store: ShopOrderStore | null | undefined): void {
  ordersOverride = store;
}

/** Test hook. Null restores the real adapter. */
export function setGoodsCheckoutProviderForTests(provider: GoodsCheckoutProvider | null): void {
  providerOverride = provider;
}
