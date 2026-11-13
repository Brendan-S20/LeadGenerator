import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { writeOutbox, type OutboxRecord } from "./outbox";
import type { EmailMessage } from "./templates";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-outbox-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("writeOutbox", () => {
  it("writes one JSON file per message, marked TEST, with the recipient, template and data intact", () => {
    const message: EmailMessage = {
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/abc123", expiresAt: new Date("2026-09-21T18:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/abc123"}` },
    };

    const path = writeOutbox(message, { dir, now: () => new Date("2026-09-21T18:04:00.000Z"), idFactory: () => "fixed" });

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(path).toContain(dir);

    const record = JSON.parse(readFileSync(path, "utf8")) as OutboxRecord;
    expect(record.to).toBe("owner@example.com");
    expect(record.replyTo).toBe("support@customerready.example");
    expect(record.template).toBe("magic_link");
    expect(record.marker).toBe("TEST");
    expect(record.sentAt).toBe("2026-09-21T18:04:00.000Z");
    const data = record.data as unknown as { linkUrl: string; expiresAt: string };
    expect(data.linkUrl).toBe("https://app.example/auth/abc123");
    // Date fields survive JSON.stringify as ISO strings, which is what a
    // magic-link reader parsing this file back off disk gets.
    expect(data.expiresAt).toBe("2026-09-21T18:00:00.000Z");
  });

  it("creates the directory if it does not exist yet", () => {
    const nested = join(dir, "does", "not", "exist", "yet");
    const message: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "subscription_canceled",
      data: {
        businessName: "Alpha",
        tenantSlug: "x",
        tierName: "Growth",
        canceledAt: new Date(),
        timing: "immediately",
        endsAt: new Date(),
        subject: "Your CustomerReady plan is canceled",
        text: "Hi,",
        test: true,
      },
    };
    const path = writeOutbox(message, { dir: nested });
    expect(readdirSync(nested)).toHaveLength(1);
    expect(path).toContain(nested);
  });

  it("writes a separate file per message rather than overwriting", () => {
    const receipt: EmailMessage = {
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "receipt",
      data: {
        tenantSlug: "x",
        tierName: "Growth",
        amountUsd: tierById("growth").priceUsd,
        paidAt: new Date(),
        nextChargeAt: null,
        subject: "Your CustomerReady receipt",
        text: "Thanks. Here's your receipt.",
        test: true,
      },
    };
    writeOutbox(receipt, { dir, idFactory: () => "a" });
    writeOutbox(receipt, { dir, idFactory: () => "b" });
    expect(readdirSync(dir)).toHaveLength(2);
  });

  it("withholds the buyer's details and Reply-To of a shop_order_paid email (ruling 2026-11-12, S9), keeping the reference and totals", async () => {
    const { buildShopOrderEmail } = await import("./shop-order");
    const message = buildShopOrderEmail({
      ownerAccountEmail: "owner@alpha.test",
      tenantSlug: "alpha-apparel",
      businessName: "Alpha Shirts",
      orderReference: "0A1B2C3D",
      fulfillment: "ship",
      lines: [{ name: "Club hoodie", label: "Size S, Color Black", qty: 1, personalization: "Sam", totalCents: 3800 }],
      subtotalCents: 3800,
      shippingLabel: "Standard",
      shippingCents: 600,
      taxCents: 0,
      totalCents: 4400,
      buyerName: "Pat Buyer",
      buyerEmail: "pat@buyer.test",
      address: { name: "Pat Buyer", line1: "1 Main St", line2: null, city: "Lansing", state: "MI", postalCode: "48901", country: "US" },
      paidAt: new Date("2026-11-11T15:05:00Z"),
      orderUrl: "https://customerready.app/account/shop/orders/0a1b2c3d-4e5f-4a6b-8c7d-9e8f7a6b5c4d",
    });
    const path = writeOutbox(message, { dir, now: () => new Date("2026-11-11T15:06:00.000Z"), idFactory: () => "fixed" });
    const raw = readFileSync(path, "utf8");
    const record = JSON.parse(raw) as OutboxRecord;
    expect(record.template).toBe("shop_order_paid");
    expect(record.to).toBe("owner@alpha.test");
    expect(record.replyTo).toBeNull();
    expect(record.data).toMatchObject({ tenantSlug: "alpha-apparel", orderReference: "0A1B2C3D", totalCents: 4400, withheld: "the buyer's details are not written to disk" });
    expect(raw).not.toMatch(/Pat Buyer|pat@buyer|Main St|48901|Lansing|Sam/);
    expect(record).not.toHaveProperty("html");
  });
});
