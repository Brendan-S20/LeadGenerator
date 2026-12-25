import type { GoodsCheckoutArgs, GoodsCheckoutLine } from "@/lib/providers/billing/stripe-goods-checkout";
import { isCatalogId, type CatalogProduct } from "@/lib/providers/db/shop-catalog";
import { storableText } from "@/lib/providers/db/storable-text";
import { ORDER_LIMITS, isFulfillment, isTaxChoice, type Fulfillment, type OrderLine, type ShippingOption, type TaxChoice } from "@/lib/providers/db/shop-orders";
import { CART_PAGE_PATH, type CartLineView, type CartView } from "./cart";
import type { CheckoutOffer } from "./settings";

/**
 * Issue #177: from a cart to a Checkout Session, and back. Pure.
 *
 * PRICES. Every line's unit price is the catalog's at this moment
 * (`cartView` read it from the live catalog, never from the cookie or the
 * form), and it rides to Stripe as `price_data[unit_amount]`. A cookie or a
 * form cannot name a price: there is no field for one.
 *
 * WHAT TRAVELS IN METADATA. Enough to write the order from the webhook alone:
 * one JSON array per line (product id, variant id, quantity,
 * personalization, product name, option label, unit cents), the delivery
 * choice, the tax choice in force, the pickup instructions shown, and the
 * flat-rate options offered so the chosen one can be named by its amount.
 * Stripe keeps each value under 500 characters; the limits here keep every
 * value under that.
 */

export const CHECKOUT_PATH = "/_checkout";
export const THANKS_PATH = "/shop/thanks";
export const CANCELED_PATH = "/shop/canceled";
export const METADATA_VERSION = "1";

export type CheckoutChoice = Fulfillment;

/** The delivery choice the cart form posted, or null for anything else. */
export function parseCheckoutForm(form: { get(name: string): FormDataEntryValue | string | null }, offer: CheckoutOffer): CheckoutChoice | null {
  const raw = form.get("fulfillment");
  const choice = typeof raw === "string" ? raw : "";
  const ship = offer.shipping.length > 0;
  const pickup = offer.pickup !== null;
  if (choice === "") {
    // One kind offered: the form carries no choice.
    if (ship && !pickup) return "ship";
    if (pickup && !ship) return "pickup";
    return null;
  }
  if (!isFulfillment(choice)) return null;
  if (choice === "ship" && !ship) return null;
  if (choice === "pickup" && !pickup) return null;
  return choice;
}

export const optionLabelOf = (line: CartLineView): string =>
  [line.size ? `Size ${line.size.value}` : "", line.color ? `Color ${line.color.value}` : ""].filter(Boolean).join(", ");

/** The hosted page's line description: the options and the personalization, or null. */
function lineDescription(line: CartLineView): string | null {
  const product = line.product as CatalogProduct;
  const parts = [optionLabelOf(line)];
  if (line.line.personalization && product.personalization) parts.push(`${product.personalization.label}: ${line.line.personalization}`);
  const text = parts.filter(Boolean).join(". ");
  return text === "" ? null : text.slice(0, 500);
}

export interface CheckoutPlan {
  readonly args: GoodsCheckoutArgs;
  readonly lines: readonly OrderLine[];
}

/**
 * The session to create for this cart, or null when nothing in it is
 * buyable. Lines not in state "ok" (sold out, short, gone) are left out, as
 * the cart page's total leaves them out.
 */
export function planCheckout(input: {
  readonly tenantSlug: string;
  readonly origin: string;
  readonly view: CartView;
  readonly offer: CheckoutOffer;
  readonly choice: CheckoutChoice;
  readonly idempotencyKey: string;
}): CheckoutPlan | null {
  const ok = input.view.lines.filter((l) => l.state === "ok" && l.product !== null && l.variant !== null);
  if (ok.length === 0 || ok.length > ORDER_LIMITS.linesPerOrder) return null;
  const lines = ok.map(
    (l): OrderLine => ({
      productId: (l.product as CatalogProduct).id,
      productName: (l.product as CatalogProduct).name,
      variantId: l.variant!.id,
      variantLabel: optionLabelOf(l),
      personalization: l.line.personalization,
      qty: l.line.qty,
      unitCents: l.unitCents,
      totalCents: l.totalCents,
    }),
  );
  const stripeLines = ok.map((l): GoodsCheckoutLine => ({ name: (l.product as CatalogProduct).name, description: lineDescription(l), unitCents: l.unitCents, qty: l.line.qty }));
  const metadata: Record<string, string> = {
    v: METADATA_VERSION,
    slug: input.tenantSlug,
    fulfillment: input.choice,
    tax: input.offer.tax,
  };
  lines.forEach((l, i) => {
    metadata[`line_${i}`] = JSON.stringify([l.productId, l.variantId, l.qty, l.personalization, l.productName, l.variantLabel, l.unitCents]);
  });
  if (input.choice === "ship") input.offer.shipping.forEach((o, i) => (metadata[`ship_${i}`] = JSON.stringify([o.label, o.cents])));
  if (input.choice === "pickup" && input.offer.pickup) metadata.pickup = input.offer.pickup.instructions.slice(0, 500);
  const base = input.origin.replace(/\/+$/, "");
  const args: GoodsCheckoutArgs = {
    accountId: input.offer.accountId,
    tenantSlug: input.tenantSlug,
    lines: stripeLines,
    shipping: input.choice === "ship" ? { kind: "ship", options: input.offer.shipping } : { kind: "pickup" },
    automaticTax: input.offer.tax === "on",
    successUrl: `${base}${THANKS_PATH}?session={CHECKOUT_SESSION_ID}`,
    cancelUrl: `${base}${CART_PAGE_PATH}?cart=checkout_canceled`,
    metadata,
    idempotencyKey: input.idempotencyKey,
  };
  return { args, lines };
}

/**
 * Room left under the stored limit for the tax Stripe adds on its own page:
 * above any standard sales tax or VAT rate.
 */
export const TAX_HEADROOM_PERCENT = 30;

/**
 * Whether what this checkout could charge is more than an order row holds:
 * the lines, the dearest shipping offered (the buyer picks on Stripe's page)
 * and, with tax on, the headroom above.
 */
export function exceedsStorableTotal(args: GoodsCheckoutArgs): boolean {
  const lines = args.lines.reduce((n, l) => n + l.unitCents * l.qty, 0);
  const shipping = args.shipping.kind === "ship" ? Math.max(0, ...args.shipping.options.map((o) => o.cents)) : 0;
  const percent = args.automaticTax ? 100 + TAX_HEADROOM_PERCENT : 100;
  return (lines + shipping) * percent > ORDER_LIMITS.maxAmountCents * 100;
}

// ------------------------------------------------------------- from metadata

export interface DecodedCheckout {
  readonly tenantSlug: string;
  readonly fulfillment: Fulfillment;
  readonly tax: TaxChoice;
  readonly lines: readonly OrderLine[];
  readonly shipping: readonly ShippingOption[];
  readonly pickupInstructions: string | null;
}

const oneLine = (v: unknown, max: number): v is string => typeof v === "string" && v.trim().length >= 1 && v.length <= max && !/[\r\n\0]/.test(v);

/**
 * The checkout our metadata described, or null when the metadata is not
 * ours or is malformed (a session created some other way is not an order
 * here). Every value is checked again: metadata is Stripe's record of what
 * we sent, but it crossed the wire.
 */
export function decodeCheckoutMetadata(metadata: Readonly<Record<string, string>>): DecodedCheckout | null {
  if (metadata.v !== METADATA_VERSION) return null;
  const slug = metadata.slug;
  if (typeof slug !== "string" || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug)) return null;
  const fulfillment = metadata.fulfillment;
  const tax = metadata.tax;
  if (!isFulfillment(fulfillment) || !isTaxChoice(tax)) return null;
  const lines: OrderLine[] = [];
  for (let i = 0; i < ORDER_LIMITS.linesPerOrder; i++) {
    const raw = metadata[`line_${i}`];
    if (raw === undefined) break;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed) || parsed.length !== 7) return null;
    const [productId, variantId, qty, rawPersonalization, rawName, rawLabel, unitCents] = parsed as unknown[];
    const clean = (v: unknown) => (typeof v === "string" ? storableText(v) : v);
    const personalization = clean(rawPersonalization) || null;
    const name = clean(rawName);
    const label = clean(rawLabel);
    if (!isCatalogId(productId) || !isCatalogId(variantId)) return null;
    if (!Number.isInteger(qty) || (qty as number) < 1 || (qty as number) > ORDER_LIMITS.qtyPerLine) return null;
    if (personalization !== null && !oneLine(personalization, ORDER_LIMITS.personalization)) return null;
    if (!oneLine(name, ORDER_LIMITS.productName)) return null;
    if (typeof label !== "string" || label.length > ORDER_LIMITS.variantLabel || /[\r\n\0]/.test(label)) return null;
    if (!Number.isInteger(unitCents) || (unitCents as number) < 0 || (unitCents as number) > 10_000_000) return null;
    lines.push({ productId, variantId, qty: qty as number, personalization: personalization as string | null, productName: name, variantLabel: label, unitCents: unitCents as number, totalCents: (unitCents as number) * (qty as number) });
  }
  if (lines.length === 0) return null;
  const shipping: ShippingOption[] = [];
  for (let i = 0; i < ORDER_LIMITS.shippingOptions; i++) {
    const raw = metadata[`ship_${i}`];
    if (raw === undefined) break;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    const [rawLabel, cents] = parsed as unknown[];
    const label = typeof rawLabel === "string" ? storableText(rawLabel) : rawLabel;
    if (!oneLine(label, ORDER_LIMITS.shippingLabel) || !Number.isInteger(cents) || (cents as number) < 0 || (cents as number) > ORDER_LIMITS.maxShippingCents) return null;
    shipping.push({ label, cents: cents as number });
  }
  const pickup = storableText((metadata.pickup ?? "").slice(0, ORDER_LIMITS.pickupInstructions));
  const pickupInstructions = fulfillment === "pickup" && pickup.trim().length > 0 ? pickup : null;
  return { tenantSlug: slug, fulfillment, tax, lines, shipping, pickupInstructions };
}

/** The flat rate the buyer chose, named by the amount Stripe charged: the first option at that amount, or "Shipping". */
export function shippingLabelFor(options: readonly ShippingOption[], chargedCents: number): string {
  return options.find((o) => o.cents === chargedCents)?.label ?? options[0]?.label ?? "Shipping";
}
