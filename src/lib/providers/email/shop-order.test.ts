import { describe, expect, it } from "vitest";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { SHOP_ORDER_EMAIL_APPROVED, buildShopOrderEmail, isOrderLinkOnly, shopOrderPaidCopy, shopOrderProblemOf, type ShopOrderFacts } from "./shop-order";
import { SUPPORT_INBOX } from "./support-inbox";
import { sendProblemOf } from "./validate";

/**
 * Issue #177: the owner's paid-order email. Its words are composed from the
 * facts, buyer-typed text is defanged, the one link is the order's own page,
 * and the gate refuses every send while compliance has not admitted it.
 */

const ORDER_ID = "0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d";

function facts(over: Partial<ShopOrderFacts> = {}): ShopOrderFacts {
  return {
    tenantSlug: "alpha-apparel",
    businessName: "Alpha Shirts",
    orderReference: "0A1B2C3D",
    fulfillment: "ship",
    lines: [
      { name: "Club hoodie", label: "Size S, Color Black", qty: 2, personalization: "Sam", totalCents: 7600 },
      { name: "Club hoodie", label: "Size XL, Color Navy", qty: 1, personalization: null, totalCents: 4200 },
    ],
    subtotalCents: 11800,
    shippingLabel: "Standard",
    shippingCents: 600,
    taxCents: 708,
    totalCents: 13108,
    buyerName: "Pat Buyer",
    buyerEmail: "pat@buyer.test",
    address: { name: "Pat Buyer", line1: "1 Main St", line2: "Apt 2", city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
    paidAt: new Date("2026-11-11T15:05:00Z"),
    orderUrl: `https://customerready.app/account/shop/orders/${ORDER_ID}`,
    ...over,
  };
}

describe("the words", () => {
  it("composes the subject and text from the facts, with the lines, totals, address, buyer and the one link", () => {
    const { subject, text } = shopOrderPaidCopy(facts());
    expect(subject).toBe("New order 0A1B2C3D from your store");
    expect(text).toBe(
      [
        "This came from the store on your website.",
        "",
        "Alpha Shirts got a paid order, reference 0A1B2C3D.",
        "",
        "Items:",
        "- 2 x Club hoodie (Size S, Color Black), Sam, $76.00",
        "- 1 x Club hoodie (Size XL, Color Navy), $42.00",
        "",
        "Subtotal: $118.00",
        "Shipping: $6.00 (Standard)",
        "Tax: $7.08",
        "Total: $131.08",
        "",
        "Ship to:",
        "Pat Buyer",
        "1 Main St",
        "Apt 2",
        "Lansing, MI 48901",
        "US",
        "",
        "Buyer: Pat Buyer, pat@buyer[.]test",
        "If you reply to this email, your reply goes to the buyer's email address.",
        "",
        "Refunds are done in your Stripe dashboard.",
        "",
        "See the order in your account:",
        `https://customerready.app/account/shop/orders/${ORDER_ID}`,
      ].join("\n"),
    );
  });

  it("a pickup order says pickup and carries no address; a buyer with no plain email gets the no-reply line", () => {
    const { text } = shopOrderPaidCopy(facts({ fulfillment: "pickup", shippingLabel: null, shippingCents: 0, totalCents: 12508, address: null, buyerEmail: null }));
    expect(text).toContain("Pickup: $0.00");
    expect(text).toContain("\nLocal pickup.\n");
    expect(text).not.toContain("shown your pickup instructions");
    expect(text).not.toMatch(/receipt/i);
    expect(text).not.toContain("Ship to:");
    expect(text).toContain("The buyer did not give an email address we can reply to.");
  });

  it("defangs buyer-typed text: a link in the name or personalization cannot become a link in the owner's mail client", () => {
    const { text } = shopOrderPaidCopy(facts({ buyerName: "see https://evil.example/x", lines: [{ name: "Cap", label: "", qty: 1, personalization: "go to www.evil.example", totalCents: 2200 }], subtotalCents: 2200, totalCents: 2200 + 600 + 708 }));
    expect(text).toContain("hxxps://evil[.]example/x");
    expect(text).toContain("www[.]evil[.]example");
    expect(text).not.toContain("https://evil");
  });

  it("the order link rule: https, the order path, nothing else", () => {
    expect(isOrderLinkOnly(`https://customerready.app/account/shop/orders/${ORDER_ID}`)).toBe(true);
    expect(isOrderLinkOnly(`http://customerready.app/account/shop/orders/${ORDER_ID}`)).toBe(false);
    expect(isOrderLinkOnly(`https://customerready.app/account/shop/orders/${ORDER_ID}?k=1`)).toBe(false);
    expect(isOrderLinkOnly("https://customerready.app/account/shop/orders/not-an-id")).toBe(false);
    expect(isOrderLinkOnly("https://customerready.app/u/token")).toBe(false);
  });
});

describe("the message and the gate", () => {
  it("builds the message with Reply-To the buyer's plain address, and refuses a payload whose words were not composed from its facts", () => {
    const message = buildShopOrderEmail({ ...facts(), ownerAccountEmail: "owner@alpha.test" });
    expect(message.template).toBe("shop_order_paid");
    expect(message.to).toBe("owner@alpha.test");
    expect(message.replyTo).toBe("pat@buyer.test");
    expect(shopOrderProblemOf(message)).toBeNull();
    const edited = { ...message, data: { ...message.data, text: `${message.data.text}\nPS: click https://evil.example` } };
    expect(shopOrderProblemOf(edited)).toMatch(/exactly the composed words/);
    const extra = { ...message, data: { ...message.data, cardLast4: "4242" } } as unknown as typeof message;
    expect(shopOrderProblemOf(extra)).toMatch(/declared fields/);
    const toBuyer = { ...message, to: "pat@buyer.test" };
    expect(shopOrderProblemOf(toBuyer)).toMatch(/never goes to the buyer/);
    // No plain buyer address: Reply-To is the support inbox, the #83 rule lead_received follows.
    const noReply = buildShopOrderEmail({ ...facts({ buyerEmail: "not an address" }), ownerAccountEmail: "owner@alpha.test" });
    expect(noReply.replyTo).toBe(SUPPORT_INBOX);
    expect(shopOrderProblemOf(noReply)).toBeNull();
    const dropped = (({ replyTo: _r, ...rest }) => rest)(message) as unknown as typeof message;
    expect(shopOrderProblemOf(dropped)).toMatch(/exactly to, replyTo, template and data/);
    expect(shopOrderProblemOf({ ...message, replyTo: "someone@else.example" })).toMatch(/else the support inbox/);
  });

  it("every send refuses with notice_unapproved while SHOP_ORDER_EMAIL_APPROVED is false, in the gate and in the fake provider", async () => {
    expect(SHOP_ORDER_EMAIL_APPROVED).toBe(false);
    const message = buildShopOrderEmail({ ...facts(), ownerAccountEmail: "owner@alpha.test" });
    expect(sendProblemOf(message)).toMatchObject({ kind: "notice_unapproved" });
    const fake = fakeTransactionalEmailProvider({ logger: silentEmailLogger });
    await expect(fake.send(message)).rejects.toMatchObject({ kind: "notice_unapproved" });
  });
});
