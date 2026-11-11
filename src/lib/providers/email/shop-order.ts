/**
 * The owner's `shop_order_paid` email (issue #177, Shop 4 of 8): a buyer paid
 * for an order on the owner's store, and the owner is told at the account
 * address only. Transactional (INV-8): it goes to the tenant owner's account
 * address and no other, about an order placed with the owner's own business.
 * The buyer gets Stripe's receipt from the business's own Stripe account;
 * nothing here goes to the buyer.
 *
 * THE GATE. `SHOP_ORDER_EMAIL_APPROVED` is false until the compliance office
 * approves the wording and amends INV-8's closed union to admit this
 * template. Until then every send refuses with `notice_unapproved`
 * (`./validate.ts`), in the fake and over SMTP alike, after the payload
 * checks, and the order is still recorded and shown in /account.
 *
 * THE WORDS are composed here from the order's facts (`shopOrderPaidCopy`),
 * and the send gate re-composes them from the payload and refuses anything
 * else, so no sentence can ride in that this file did not write.
 *
 * DEFANGING, as `lead_received`: in every field the buyer typed (name,
 * personalization, the address lines), `https://` becomes `hxxps://`,
 * `http://` becomes `hxxp://`, and each dot in a domain becomes `[.]`. The
 * buyer's email stays unchanged as the Reply-To header only.
 *
 * THE LINK. At most one: the order's own page in the owner's account,
 * `https://<control host>/account/shop/orders/<id>`, with no query, fragment
 * or credentials.
 */

import type { TransactionalEmail } from "../types";
import { defang, oneLine } from "./lead-received";
import { isSingleAddress, type EmailMessage } from "./templates";

export const SHOP_ORDER_EMAIL_APPROVED = false as boolean;

export const SHOP_ORDER_VERSION = 1 as const;

export const SHOP_ORDER_LINES_MAX = 12;

export const SHOP_ORDER_LINES = Object.freeze({
  subject: "New order {ref} from your store",
  first: "This came from the store on your website.",
  business: "{business} got a paid order, reference {ref}.",
  items: "Items:",
  shipTo: "Ship to:",
  pickup: "Local pickup. The buyer was shown your pickup instructions.",
  buyer: "Buyer: {buyer}",
  replyGiven: "If you reply to this email, your reply goes to the buyer's email address.",
  replyNone: "The buyer did not give an email address we can reply to.",
  receipt: "Stripe sent the buyer a receipt. Refunds are done in your Stripe dashboard.",
  account: "See the order in your account:",
});

export interface ShopOrderEmailLine {
  readonly name: string;
  /** "Size M, Color Navy" or "". */
  readonly label: string;
  readonly qty: number;
  readonly personalization: string | null;
  readonly totalCents: number;
}

export interface ShopOrderEmailAddress {
  readonly name: string;
  readonly line1: string;
  readonly line2: string | null;
  readonly city: string;
  readonly state: string;
  readonly postalCode: string;
  readonly country: string;
}

export interface ShopOrderPaidEmailData {
  readonly tenantSlug: string;
  readonly businessName: string;
  /** The short reference shown in /account. */
  readonly orderReference: string;
  readonly fulfillment: "ship" | "pickup";
  readonly lines: readonly ShopOrderEmailLine[];
  readonly subtotalCents: number;
  readonly shippingLabel: string | null;
  readonly shippingCents: number;
  readonly taxCents: number;
  readonly totalCents: number;
  readonly buyerName: string | null;
  readonly buyerEmail: string | null;
  readonly address: ShopOrderEmailAddress | null;
  readonly paidAt: Date;
  /** The order's page in the owner's account: https, `/account/shop/orders/<id>`, nothing else. */
  readonly orderUrl: string;
  readonly subject: string;
  readonly text: string;
}

export type ShopOrderFacts = Omit<ShopOrderPaidEmailData, "subject" | "text">;

const SLUG = /^[a-z0-9][a-z0-9-]{0,61}[a-z0-9]$/;
const ORDER_PATH = /^\/account\/shop\/orders\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** The order link rule: https, the order path, nothing else. */
export function isOrderLinkOnly(link: unknown): link is string {
  if (typeof link !== "string") return false;
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return false;
  }
  if (url.protocol !== "https:") return false;
  if (url.username || url.password || url.search || url.hash) return false;
  return ORDER_PATH.test(url.pathname) && link === `${url.origin}${url.pathname}`;
}

const cents = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 100_000_000;

/** Why these facts cannot compose the email, or null. Never quotes a value. */
export function shopOrderFactsProblem(f: ShopOrderFacts): string | null {
  const text = (v: unknown, max: number, min = 1) => typeof v === "string" && oneLine(v).length >= min && [...v].length <= max;
  if (typeof f.tenantSlug !== "string" || !SLUG.test(f.tenantSlug)) return "needs a tenant slug";
  if (!text(f.businessName, 200)) return "needs the business name";
  if (typeof f.orderReference !== "string" || !/^[A-Z0-9]{8}$/.test(f.orderReference)) return "needs the order reference";
  if (f.fulfillment !== "ship" && f.fulfillment !== "pickup") return "needs ship or pickup";
  if (!Array.isArray(f.lines) || f.lines.length < 1 || f.lines.length > SHOP_ORDER_LINES_MAX) return `carries 1 to ${SHOP_ORDER_LINES_MAX} lines`;
  for (const l of f.lines) {
    if (!l || typeof l !== "object") return "carries lines as objects";
    if (!text(l.name, 120) || typeof l.label !== "string" || [...l.label].length > 100) return "carries a name and label on every line";
    if (!Number.isInteger(l.qty) || l.qty < 1 || l.qty > 20) return "carries a quantity from 1 to 20 on every line";
    if (l.personalization !== null && !text(l.personalization, 100)) return "carries personalization as text within its limit";
    if (!cents(l.totalCents)) return "carries whole cents on every line";
  }
  if (![f.subtotalCents, f.shippingCents, f.taxCents, f.totalCents].every(cents)) return "carries whole-cent amounts";
  if (f.totalCents !== f.subtotalCents + f.shippingCents + f.taxCents) return "carries a total that adds up";
  if (f.shippingLabel !== null && !text(f.shippingLabel, 60)) return "carries a shipping label as one line";
  if (f.fulfillment === "pickup" && (f.shippingLabel !== null || f.address !== null)) return "carries no shipping on a pickup order";
  if (f.buyerName !== null && !text(f.buyerName, 200)) return "carries a buyer name as one line";
  if (f.buyerEmail !== null && !text(f.buyerEmail, 254)) return "carries an email only as text within its limit";
  if (f.address !== null) {
    const a = f.address;
    if (!a || typeof a !== "object") return "carries the address as an object";
    for (const v of [a.name, a.line1, a.city, a.state, a.postalCode, a.country]) if (typeof v !== "string" || [...v].length > 200) return "carries address fields as text within their limits";
    if (a.line2 !== null && (typeof a.line2 !== "string" || [...a.line2].length > 200)) return "carries address line 2 as text within its limit";
    if (oneLine(a.line1).length === 0) return "carries an address with a first line";
  }
  if (!(f.paidAt instanceof Date) || Number.isNaN(f.paidAt.getTime())) return "needs the time it was paid";
  if (!isOrderLinkOnly(f.orderUrl)) return "carries only the order link";
  return null;
}

const money = (c: number) => `$${Math.floor(c / 100).toLocaleString("en-US")}.${String(c % 100).padStart(2, "0")}`;
const typed = (v: string) => defang(oneLine(v));

/** The buyer's address for Reply-To, or null: trimmed, and only when it is one plain address. */
export function buyerReplyTo(email: string | null): string | null {
  const value = email?.trim() ?? "";
  return isSingleAddress(value) ? value : null;
}

export function shopOrderPaidCopy(f: ShopOrderFacts): { subject: string; text: string } {
  const problem = shopOrderFactsProblem(f);
  if (problem) throw new Error(`shop_order_paid ${problem}.`);
  const ref = f.orderReference;
  const lines = [SHOP_ORDER_LINES.first, "", SHOP_ORDER_LINES.business.replace("{business}", oneLine(f.businessName)).replace("{ref}", ref), "", SHOP_ORDER_LINES.items];
  for (const l of f.lines) {
    const label = l.label.trim() ? ` (${typed(l.label)})` : "";
    const personal = l.personalization ? `, ${typed(l.personalization)}` : "";
    lines.push(`- ${l.qty} x ${typed(l.name)}${label}${personal}, ${money(l.totalCents)}`);
  }
  lines.push("", `Subtotal: ${money(f.subtotalCents)}`);
  lines.push(f.fulfillment === "ship" ? `Shipping: ${money(f.shippingCents)}${f.shippingLabel ? ` (${typed(f.shippingLabel)})` : ""}` : "Pickup: $0.00");
  lines.push(`Tax: ${money(f.taxCents)}`, `Total: ${money(f.totalCents)}`, "");
  if (f.fulfillment === "ship" && f.address) {
    const a = f.address;
    lines.push(SHOP_ORDER_LINES.shipTo);
    if (oneLine(a.name)) lines.push(typed(a.name));
    lines.push(typed(a.line1));
    if (a.line2 && oneLine(a.line2)) lines.push(typed(a.line2));
    lines.push(typed(`${a.city}, ${a.state} ${a.postalCode}`.trim()), typed(a.country));
  } else if (f.fulfillment === "ship") {
    lines.push(SHOP_ORDER_LINES.shipTo, "(no address was collected)");
  } else {
    lines.push(SHOP_ORDER_LINES.pickup);
  }
  const buyer = [f.buyerName ? typed(f.buyerName) : "", f.buyerEmail ? typed(f.buyerEmail) : ""].filter(Boolean).join(", ");
  lines.push("", SHOP_ORDER_LINES.buyer.replace("{buyer}", buyer || "(not given)"));
  lines.push(buyerReplyTo(f.buyerEmail) ? SHOP_ORDER_LINES.replyGiven : SHOP_ORDER_LINES.replyNone);
  lines.push("", SHOP_ORDER_LINES.receipt, "", SHOP_ORDER_LINES.account, f.orderUrl);
  return { subject: SHOP_ORDER_LINES.subject.replace("{ref}", ref), text: lines.join("\n") };
}

export interface ShopOrderInput extends ShopOrderFacts {
  /** The tenant owner's account address. The only recipient. */
  readonly ownerAccountEmail: string;
}

export type ShopOrderMessage = Extract<EmailMessage, { template: "shop_order_paid" }>;

export function buildShopOrderEmail(input: ShopOrderInput): ShopOrderMessage {
  const { ownerAccountEmail, ...facts } = input;
  const { subject, text } = shopOrderPaidCopy(facts);
  const replyTo = buyerReplyTo(facts.buyerEmail);
  return { to: ownerAccountEmail, ...(replyTo ? { replyTo } : {}), template: "shop_order_paid", data: { ...facts, subject, text } };
}

export async function sendShopOrderEmail(sender: TransactionalEmail, input: ShopOrderInput): Promise<void> {
  await sender.send(buildShopOrderEmail(input));
}

const DATA_KEYS = [
  "address",
  "buyerEmail",
  "buyerName",
  "fulfillment",
  "lines",
  "orderReference",
  "orderUrl",
  "paidAt",
  "shippingCents",
  "shippingLabel",
  "subject",
  "subtotalCents",
  "taxCents",
  "tenantSlug",
  "text",
  "totalCents",
  "businessName",
].sort();

const sameKeys = (o: object, keys: readonly string[]) => JSON.stringify(Object.keys(o).sort()) === JSON.stringify([...keys].sort());

/**
 * Why this message may not be delivered, ignoring the approval gate, or
 * null. Exactly the declared fields, past a cast too; `to` one plain address
 * and never the buyer's own; Reply-To the buyer's email exactly when it is
 * one plain address; the subject and text exactly the composition of the
 * facts. Never quotes a value.
 */
export function shopOrderProblemOf(message: ShopOrderMessage): string | null {
  const invalid = (why: string) => `The shop_order_paid template ${why}.`;
  const withReply = ["data", "replyTo", "template", "to"];
  const withoutReply = ["data", "template", "to"];
  if (!sameKeys(message, withReply) && !sameKeys(message, withoutReply)) return invalid("carries exactly to, template, data and, when the buyer gave an email, replyTo");
  if (!isSingleAddress(message.to.trim())) return invalid("goes to one plain account address");
  const data = message.data as unknown;
  if (data === null || typeof data !== "object" || !sameKeys(data, DATA_KEYS)) return invalid("carries exactly its declared fields and nothing else");
  const d = message.data;
  const problem = shopOrderFactsProblem(d);
  if (problem) return invalid(problem);
  const expectedReply = buyerReplyTo(d.buyerEmail);
  if (expectedReply !== null && message.replyTo !== expectedReply) return invalid("replies to the buyer's email exactly when it is one plain address");
  if (expectedReply === null && message.replyTo !== undefined) return invalid("carries no replyTo when the buyer gave no plain address");
  if (expectedReply !== null && message.to.trim().toLowerCase() === expectedReply.toLowerCase()) return invalid("never goes to the buyer");
  const composed = shopOrderPaidCopy(d);
  if (composed.subject !== d.subject || composed.text !== d.text) return invalid("carries exactly the composed words for its facts");
  return null;
}
