import { shopAddonPriceLine } from "@/lib/providers/billing/addons";
import type { OrderStatus } from "@/lib/providers/db/shop-orders";
import type { CheckoutBlocker } from "./settings";

/**
 * Fixed copy for checkout settings, orders and the tenant site's checkout
 * pages (issue #177). Every refusal travels in a redirect as a code and
 * shows one plain sentence from here, never text from the request. Draft:
 * pending Brendan's legal and visual gates on the PR.
 */

export const SETTINGS_HEADING = "Delivery and tax";
export const SETTINGS_INTRO = `Set how orders reach your customers and whether Stripe collects sales tax. Checkout opens on your store once Stripe is connected, a tax choice is made, and at least one delivery option is set. The store add-on is ${shopAddonPriceLine()} on any plan, and CustomerReady takes no share of your sales.`;
export const SETTINGS_UNAVAILABLE = "Store settings are not available right now. Nothing you saved is lost.";

export const TAX_HEADING = "Sales tax";
export const TAX_INTRO = "Pick one. Neither is chosen for you, and your store cannot take orders until you pick.";
export const TAX_ON_LABEL = "Charge sales tax with Stripe Tax";
export const TAX_ON_NOTE = "Stripe works out the tax for each order from the buyer's address and adds it at checkout. Stripe Tax runs on your own Stripe account, and Stripe bills you for it.";
export const TAX_OFF_LABEL = "Do not charge sales tax at checkout";
export const TAX_OFF_NOTE = "No tax is added to any order. You are responsible for collecting and paying any sales tax you owe.";
export const TAX_CHOSEN_LINE = "Current choice: {choice}, set {when}.";
export const TAX_NOT_CHOSEN_LINE = "No choice made yet.";
export const TAX_CHOICE_LABEL: Readonly<Record<"on" | "off", string>> = { on: "Stripe Tax on", off: "no sales tax charged" };

export const DELIVERY_HEADING = "Shipping and pickup";
export const DELIVERY_INTRO = "Up to two flat shipping rates, local pickup, or both. The buyer picks one at checkout. Shipping collects a US address; pickup does not.";
export const SHIPPING_NOTE = "A label the buyer sees, like \"Standard shipping\" or \"Local delivery\", and a flat price in dollars. Leave both blank to drop the option.";
export const PICKUP_LABEL = "Offer local pickup, free";
export const PICKUP_NOTE = "What the buyer is told after paying: where to come, when, and what to bring. Shown on the thank-you page and kept with the order.";

export const READINESS_OPEN = "Checkout is open. Buyers can pay on your store.";
export const READINESS_CLOSED = "Checkout is not open yet. Still needed:";
export const BLOCKER_LINE: Readonly<Record<CheckoutBlocker, string>> = {
  disabled: "The store is not open yet.",
  unavailable: "Store settings are not available right now.",
  not_connected: "Connect Stripe and finish its setup, so your account can take payments.",
  no_tax_choice: "Pick whether to charge sales tax.",
  no_delivery: "Add a shipping rate or offer local pickup.",
};

export const SETTINGS_SAVED: Readonly<Record<string, string>> = {
  tax_saved: "Tax choice saved.",
  delivery_saved: "Delivery options saved.",
};

export const SETTINGS_REFUSED: Readonly<Record<string, string>> = {
  disabled: "The store is not open yet.",
  unavailable: SETTINGS_UNAVAILABLE,
  tax_choice: "Pick one of the two tax choices.",
  shipping_label: "Give each shipping rate a label, up to 60 characters.",
  shipping_price: "A shipping price is in dollars, like 6 or 6.50, up to $500.",
  too_many_shipping: "Up to two shipping rates.",
  pickup_instructions: "Pickup needs instructions for the buyer, up to 500 characters.",
  not_found: "That is not in your store.",
  status: "That order cannot be marked that way.",
  no_delivery: "Add a shipping rate or offer local pickup.",
};

export type SettingsMessage = { readonly tone: "ok" | "error"; readonly line: string };

/** The line for `?settings=`, from fixed copy only. */
export function settingsMessage(value: string | undefined): SettingsMessage | undefined {
  if (!value) return undefined;
  if (Object.prototype.hasOwnProperty.call(SETTINGS_SAVED, value)) return { tone: "ok", line: SETTINGS_SAVED[value]! };
  if (Object.prototype.hasOwnProperty.call(SETTINGS_REFUSED, value)) return { tone: "error", line: SETTINGS_REFUSED[value]! };
  return undefined;
}

export const ORDERS_HEADING = "Orders";
export const ORDERS_INTRO = "Every paid order from your store, newest first. Refunds are done in your Stripe dashboard and show here once Stripe tells us.";
export const ORDERS_EMPTY = "No orders yet.";
export const ORDERS_UNAVAILABLE = "Orders are not available right now.";
export const ORDER_NOT_FOUND = "That order is not in your store.";

export const STATUS_LABEL: Readonly<Record<OrderStatus, string>> = {
  paid: "Paid",
  fulfilled: "Fulfilled",
  picked_up: "Picked up",
  refunded: "Refunded",
};

export const FULFILLMENT_LABEL: Readonly<Record<"ship" | "pickup", string>> = { ship: "Ship", pickup: "Pickup" };

export const MARK_FULFILLED = "Mark fulfilled";
export const MARK_PICKED_UP = "Mark picked up";
export const REFUND_NOTE = "To refund, open the payment in your Stripe dashboard. The order shows as refunded here once Stripe tells us.";
export const PARTLY_REFUNDED_LINE = "Partly refunded: {amount}.";
export const OWNER_EMAIL_PENDING = "Email to you: not sent yet.";
export const BUYER_SCRUBBED_LINE = "Buyer details removed on {when} under the retention rule. The amounts, items and Stripe record stay.";
export const OWNER_EMAIL_SENT = "Email to you: sent {when}.";

export const ORDER_SAVED: Readonly<Record<string, string>> = {
  fulfilled: "Marked fulfilled.",
  picked_up: "Marked picked up.",
};

export function orderMessage(value: string | undefined): SettingsMessage | undefined {
  if (!value) return undefined;
  if (Object.prototype.hasOwnProperty.call(ORDER_SAVED, value)) return { tone: "ok", line: ORDER_SAVED[value]! };
  if (Object.prototype.hasOwnProperty.call(SETTINGS_REFUSED, value)) return { tone: "error", line: SETTINGS_REFUSED[value]! };
  return undefined;
}

// ------------------------------------------------------------- tenant site

export const CART_CHECKOUT_CLOSED = "Tax and shipping are worked out at checkout. Online checkout is not open yet.";
export const CART_CHECKOUT_OPEN_TAX_ON = "Shipping and sales tax are added at checkout.";
export const CART_CHECKOUT_OPEN_TAX_OFF = "Shipping is added at checkout. No sales tax is charged.";
export const CART_DELIVERY_LEGEND = "Delivery";
export const CART_SHIP_LABEL = "Ship to me";
export const CART_PICKUP_LABEL = "Local pickup, free";
export const CART_PAY_BUTTON = "Pay with Stripe";
export const CART_PAY_NOTE = "You pay on Stripe's secure page.";

export const THANKS_TITLE = "Thank you";
export const THANKS_PAID = "Your order is paid.";
export const THANKS_PENDING = "Your payment went through. Your order will show here in a moment.";
export const THANKS_REFERENCE = "Order reference: {ref}";
export const THANKS_PICKUP_HEADING = "Pickup";
export const THANKS_SHIP_LINE = "We will ship it to the address you gave.";
export const CANCELED_TITLE = "Checkout canceled";
export const CANCELED_LINE = "Nothing was charged. Your cart is as you left it.";
export const BACK_TO_CART = "Back to Your Cart";
export const BACK_TO_SHOP = "Back to the Shop";
