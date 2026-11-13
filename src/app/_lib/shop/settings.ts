import type { ConnectStore } from "@/lib/providers/db/stripe-connect";
import { connectStatusOf } from "@/lib/providers/db/stripe-connect";
import {
  ORDER_LIMITS,
  OrderError,
  isOrderError,
  isTaxChoice,
  validDeliveryDraft,
  type DeliveryDraft,
  type OrderAct,
  type OrderProblem,
  type ShippingOption,
  type ShopSettings,
  type ShopSettingsStore,
  type TaxChoice,
} from "@/lib/providers/db/shop-orders";
import { shopEnabled } from "./flag";

/**
 * Issue #177: the shop's checkout settings as the owner sets them on
 * /account/shop/settings, and the one answer to "may this shop take an order
 * right now" (`checkoutReadiness`), read by the cart page and `/_checkout`.
 *
 * THE TAX CHOICE (Brendan, Nov 10 2026, 2:37 PM ET: "Let each shop choose
 * Stripe Tax"). Explicit: the form offers on and off with neither
 * preselected, the store records which, who and when, and checkout does not
 * open until one is recorded. Off means no tax is charged, and the page says
 * plainly that the business collects and pays its own sales tax. On means
 * Stripe Tax runs on the business's own Stripe account and Stripe bills the
 * business for it. The owner can change it later; the change is recorded
 * the same way.
 *
 * DELIVERY. Up to two flat-rate shipping options and local pickup, a $0
 * option with the instructions the buyer is shown. Checkout needs at least
 * one of the three, or a buyer could pay and nothing could be handed over.
 */

export type SettingsRefusal = OrderProblem | "disabled" | "unavailable" | "no_delivery";

export type SettingsResult<T = ShopSettings> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: SettingsRefusal };

export interface SettingsDeps {
  readonly store: ShopSettingsStore | null;
  readonly enabled?: boolean;
}

const refuse = (reason: SettingsRefusal): { readonly ok: false; readonly reason: SettingsRefusal } => ({ ok: false, reason });

async function guarded(deps: SettingsDeps, run: (store: ShopSettingsStore) => Promise<ShopSettings>): Promise<SettingsResult> {
  if (!(deps.enabled ?? shopEnabled())) return refuse("disabled");
  if (!deps.store) return refuse("unavailable");
  try {
    return { ok: true, value: await run(deps.store) };
  } catch (error) {
    if (isOrderError(error)) return refuse(error.problem);
    throw error;
  }
}

export async function chooseTax(slug: string, choice: unknown, act: OrderAct, deps: SettingsDeps): Promise<SettingsResult> {
  if (!isTaxChoice(choice)) return refuse("tax_choice");
  return guarded(deps, (store) => store.chooseTax(slug, choice, act));
}

export async function saveDelivery(slug: string, draft: DeliveryDraft, act: OrderAct, deps: SettingsDeps): Promise<SettingsResult> {
  return guarded(deps, (store) => store.saveDelivery(slug, draft, act));
}

// ------------------------------------------------------------- the form

export interface FormLike {
  get(name: string): FormDataEntryValue | string | null;
}

const field = (form: FormLike, name: string): string => {
  const v = form.get(name);
  return typeof v === "string" ? v : "";
};

/** "6", "6.50", "$6.50" or "" to whole cents; null for anything else. */
export function centsOf(value: string): number | null {
  const t = value.trim().replace(/^\$/, "").replace(/,/g, "");
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(t)) return null;
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number((frac + "00").slice(0, 2));
}

/**
 * The delivery form: `ship_1_label`, `ship_1_price`, `ship_2_label`,
 * `ship_2_price` (a slot with both blank is not offered; one blank is a
 * refusal), `pickup` on or off, `pickup_instructions`. Throws an OrderError
 * naming the first problem, the same one the store would raise.
 */
export function deliveryDraftFromForm(form: FormLike): DeliveryDraft {
  const shipping: ShippingOption[] = [];
  for (const n of [1, 2]) {
    const label = field(form, `ship_${n}_label`).trim();
    const price = field(form, `ship_${n}_price`).trim();
    if (label === "" && price === "") continue;
    const cents = centsOf(price);
    if (label === "") throw new OrderError("shipping_label");
    if (cents === null) throw new OrderError("shipping_price");
    shipping.push({ label, cents });
  }
  const pickup = field(form, "pickup") === "on" ? { instructions: field(form, "pickup_instructions") } : null;
  return validDeliveryDraft({ shipping, pickup });
}

// ------------------------------------------------------------- readiness

export type CheckoutBlocker = "disabled" | "unavailable" | "not_connected" | "no_tax_choice" | "no_delivery";

/** Everything the cart page and `/_checkout` need to offer a checkout, from the stores alone. */
export interface CheckoutOffer {
  readonly accountId: string;
  readonly tax: TaxChoice;
  readonly shipping: readonly ShippingOption[];
  readonly pickup: { readonly instructions: string } | null;
}

export type CheckoutReadiness = { readonly open: true; readonly offer: CheckoutOffer } | { readonly open: false; readonly blockers: readonly CheckoutBlocker[] };

export interface ReadinessDeps {
  readonly settings: ShopSettingsStore | null;
  readonly connect: ConnectStore | null;
  readonly enabled?: boolean;
}

/**
 * Open only when all hold: SHOP_ENABLED, both stores wired, the tenant's
 * connected account takes charges, a tax choice is recorded, and at least one
 * delivery option exists. Every blocker is named, so the settings page can
 * list what is left.
 */
export async function checkoutReadiness(slug: string, deps: ReadinessDeps): Promise<CheckoutReadiness> {
  if (!(deps.enabled ?? shopEnabled())) return { open: false, blockers: ["disabled"] };
  if (!deps.settings || !deps.connect) return { open: false, blockers: ["unavailable"] };
  const [settings, connect] = await Promise.all([deps.settings.settings(slug), deps.connect.forTenant(slug)]);
  const blockers: CheckoutBlocker[] = [];
  const status = connectStatusOf(connect);
  if (status !== "charges_enabled" && status !== "payouts_enabled") blockers.push("not_connected");
  if (!settings?.tax) blockers.push("no_tax_choice");
  if (!settings || (settings.shipping.length === 0 && settings.pickup === null)) blockers.push("no_delivery");
  if (blockers.length > 0 || !settings?.tax || !connect) return { open: false, blockers };
  return { open: true, offer: { accountId: connect.accountId, tax: settings.tax.choice, shipping: settings.shipping, pickup: settings.pickup } };
}

export type OwnerSettingsView =
  | { readonly kind: "hidden" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly settings: ShopSettings | null; readonly readiness: CheckoutReadiness };

export async function ownerSettingsView(slug: string, deps: ReadinessDeps): Promise<OwnerSettingsView> {
  if (!(deps.enabled ?? shopEnabled())) return { kind: "hidden" };
  if (!deps.settings) return { kind: "unavailable" };
  const [settings, readiness] = await Promise.all([deps.settings.settings(slug), checkoutReadiness(slug, deps)]);
  return { kind: "ready", settings, readiness };
}

export { ORDER_LIMITS };
