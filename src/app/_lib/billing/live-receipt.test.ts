import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BillingEvent } from "@/lib/providers/billing";
import type { EmailMessage } from "@/lib/providers/email";
import { ensureTenant, useStoreBackend } from "@/app/_lib/testing/store-backend";

/**
 * Issue #38: the live checkout receipt, below the route. The business is in
 * California, so its dates read in Pacific time (`timeZoneForState` through
 * `ownerTimeZoneOf`), not Eastern. The record and its ledger are the real
 * store's.
 */

const region = vi.hoisted(() => ({ value: "CA" as string | null }));
vi.mock("@/app/_lib/sites/store", () => ({ loadProspect: async () => ({ facts: { region: region.value } }) }));

const { sendLiveCheckoutReceipt, receiptEmailKey } = await import("./live-receipt");
const { buildLiveCheckoutReceiptMessage } = await import("@/app/_lib/accounts/customer-notices");
const { emptySubscription, loadSubscription, saveSubscription, overwriteSubscription } = await import("./store");

useStoreBackend();

const SLUG = "sierra-plumbing";
const SESSION = "cs_live_sierra1";
const OWNER = "owner@sierra.test";
/** 05:30 UTC on Nov 17: still Monday, November 16 in Los Angeles, already Tuesday the 17th in New York. */
const NEXT = new Date("2026-11-17T05:30:00.000Z");
const PAID = new Date("2026-10-17T06:15:00.000Z");
const NOW = new Date("2026-10-17T06:16:00.000Z");

const event = (over: Partial<Extract<BillingEvent, { type: "checkout.completed" }>> = {}): BillingEvent => ({
  type: "checkout.completed",
  sessionId: SESSION,
  tenantSlug: SLUG,
  tier: "foundation",
  occurredAt: PAID,
  test: false,
  providerEventId: "evt_live_sierra",
  ...over,
});

const charge = { live: true, amountPaidCents: 14900, currency: "usd", paidAt: PAID, nextChargeAt: NEXT };

let dir: string;
let saved: string | undefined;
let sent: EmailMessage[];
let reads: number;

function deps(over: Record<string, unknown> = {}) {
  return {
    charge: async () => {
      reads += 1;
      return charge;
    },
    send: async (_slug: string, message: EmailMessage) => {
      sent.push(message);
      return true;
    },
    origin: "https://customerready.app",
    siteLink: async (slug: string) => `https://${slug}.customerready.app/?k=v1.test`,
    now: NOW,
    ...over,
  };
}

beforeEach(async () => {
  saved = process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  dir = mkdtempSync(join(tmpdir(), "northlight-live-receipt-"));
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = dir;
  region.value = "CA";
  sent = [];
  reads = 0;
  await ensureTenant(SLUG);
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "active", ownerEmail: OWNER, tier: "foundation", activeSessionId: SESSION, live: true });
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  if (saved === undefined) delete process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR;
  else process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = saved;
});

describe("sendLiveCheckoutReceipt", () => {
  it("sends one receipt with the amount paid, the plan, the next charge in the business's zone and the cancel line", async () => {
    expect(await sendLiveCheckoutReceipt(event(), deps())).toEqual({ status: "sent" });
    expect(sent).toHaveLength(1);
    const message = sent[0]!;
    expect(message.to).toBe(OWNER);
    expect(message.template).toBe("receipt");
    const data = message.data as { text: string; tierName: string; amountUsd: number; test: boolean };
    expect(data).toMatchObject({ tierName: "Foundation", amountUsd: 149, test: false });
    expect(data.text).toContain("Paid $149.00 on Friday, October 16.");
    expect(data.text).toContain("Next charge: Monday, November 16.");
    expect(data.text).toContain("Cancel any time from your account page. No fee, no notice period.");
    expect((await loadSubscription(SLUG)).processedEventKeys).toContain(receiptEmailKey(SESSION));
  });

  it("a business with no state on file reads Eastern, as every notice did before", async () => {
    region.value = null;
    await sendLiveCheckoutReceipt(event(), deps());
    expect((sent[0]!.data as { text: string }).text).toContain("Next charge: Tuesday, November 17.");
  });

  it("a second call for the same session sends nothing and reads nothing", async () => {
    await sendLiveCheckoutReceipt(event(), deps());
    expect(await sendLiveCheckoutReceipt(event({ providerEventId: "evt_live_sierra_again" }), deps())).toEqual({ status: "skipped", reason: "already_sent" });
    expect(sent).toHaveLength(1);
    expect(reads).toBe(1);
  });

  it("a send that throws leaves no ledger key, so the retry sends", async () => {
    const failing = deps({
      send: async () => {
        throw new Error("smtp down");
      },
    });
    await expect(sendLiveCheckoutReceipt(event(), failing)).rejects.toThrow("smtp down");
    expect((await loadSubscription(SLUG)).processedEventKeys).not.toContain(receiptEmailKey(SESSION));
    expect(await sendLiveCheckoutReceipt(event(), deps())).toEqual({ status: "sent" });
  });

  it("no sender is a named refusal, and nothing is marked sent", async () => {
    expect(await sendLiveCheckoutReceipt(event(), deps({ send: async () => false }))).toEqual({ status: "refused", reason: "email_unavailable" });
    expect((await loadSubscription(SLUG)).processedEventKeys).toEqual([]);
  });

  it("sends nothing for a test checkout, another session, or a record that is not live and active", async () => {
    expect(await sendLiveCheckoutReceipt(event({ test: true }), deps())).toEqual({ status: "skipped", reason: "not_live_checkout" });
    expect(await sendLiveCheckoutReceipt(event({ sessionId: "cs_live_other" }), deps())).toEqual({ status: "skipped", reason: "not_the_plan" });
    const loaded = await loadSubscription(SLUG);
    await saveSubscription({ ...loaded, state: "canceled" }, undefined, loaded);

    expect(await sendLiveCheckoutReceipt(event(), deps())).toEqual({ status: "skipped", reason: "not_the_plan" });
    expect(sent).toEqual([]);
    expect(reads).toBe(0);
  });
});

describe("buildLiveCheckoutReceiptMessage refusals", () => {
  const opts = { origin: "https://customerready.app", siteLink: async () => "https://x.customerready.app/?k=v1.t", now: NOW, timeZone: "America/Los_Angeles" };

  it("refuses a charge that is not live, not in US dollars, or not a whole amount", async () => {
    const record = await loadSubscription(SLUG);
    for (const bad of [
      { ...charge, live: false },
      { ...charge, currency: "cad" },
      { ...charge, amountPaidCents: 149.5 },
    ]) {
      expect(await buildLiveCheckoutReceiptMessage(record, bad, opts)).toEqual({ ok: false, reason: "no_receipt" });
    }
  });

  it("drops the next charge line when Stripe schedules none", async () => {
    const built = await buildLiveCheckoutReceiptMessage(await loadSubscription(SLUG), { ...charge, nextChargeAt: null }, opts);
    expect(built.ok).toBe(true);
    if (built.ok) expect((built.message.data as { text: string }).text).not.toContain("Next charge");
  });
});
