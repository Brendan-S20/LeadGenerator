import { describe, expect, it } from "vitest";
import { afterCancelBillLine, cancelFinePrint } from "./billing-lines";
import { CANCEL_BUTTON_FINE_PRINT, CANCEL_BUTTON_FINE_PRINT_PAUSED } from "./copy";
import { accountModel } from "@/app/control/account/model";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { fakeBillingProvider } from "@/lib/providers/billing";
import { lastBillLetGoOf, waitingBillOf } from "./tenant-state";

const NOW = new Date("2026-12-26T17:00:00.000Z");
const TZ = "America/Detroit";
const planEndsAt = new Date("2027-01-20T17:00:00.000Z");
const plan = { kind: "plan", amountCents: 14900, periodStart: new Date("2026-12-20T17:00:00.000Z"), planEndsAt } as const;
const separate = { kind: "separate", amountCents: 2500, planEndsAt } as const;
const NO_AMOUNT = "Month to month, no retention offer, no fee for canceling. If you have an unpaid bill, we will still charge your card for it. Your plan will not renew.";

describe("the cancel lines", () => {
  it("no unpaid bill: the lines are the ones the page already had", () => {
    expect(cancelFinePrint({ kind: "none" }, false, NOW, TZ)).toBe(CANCEL_BUTTON_FINE_PRINT);
    expect(cancelFinePrint({ kind: "none" }, true, NOW, TZ)).toBe(CANCEL_BUTTON_FINE_PRINT_PAUSED);
    expect(afterCancelBillLine({ kind: "none" })).toBeNull();
  });

  it("one bill: its amount and dates, and the line after a cancel", () => {
    expect(cancelFinePrint(plan, false, NOW, TZ)).toBe(
      "Month to month, no retention offer, no fee for canceling. Your $149.00 bill for Sunday, December 20 to Wednesday, January 20, 2027 is not paid yet. If you cancel, we will still charge your card for it. After that, you are not charged again. If it is paid, your plan and your site stay up until Wednesday, January 20, 2027.",
    );
    expect(cancelFinePrint(separate, false, NOW, TZ)).toBe(
      "Month to month, no retention offer, no fee for canceling. You have a separate unpaid bill of $25.00. If you cancel, we will still charge your card for it. After that, you are not charged again. Your plan and your site stay up until Wednesday, January 20, 2027.",
    );
    expect(afterCancelBillLine(plan)).toBe("Your $149.00 bill is still due. We will charge your card for it. After that, you are not charged again.");
  });

  it("anything else names no amount", () => {
    expect(cancelFinePrint({ kind: "unclear" }, false, NOW, TZ)).toBe(NO_AMOUNT);
    expect(cancelFinePrint({ kind: "unknown" }, false, NOW, TZ)).toBe(NO_AMOUNT);
    expect(cancelFinePrint(plan, true, NOW, TZ)).toBe(NO_AMOUNT);
    expect(afterCancelBillLine({ kind: "unclear" })).toBeNull();
    expect(afterCancelBillLine({ kind: "unknown" })).toBeNull();
  });

  it("a failed read is unknown, never none", async () => {
    const fails = { env: {}, loadRecord: async () => Promise.reject(new Error("store down")), controls: () => { throw new Error("not used"); } };
    expect(await waitingBillOf("fixture-cancel-lines", fails)).toEqual({ kind: "unknown" });
  });
});

describe("the canceled line", () => {
  const LET_GO = "Your plan is canceled and will not renew.";
  const USUAL = "Your plan is canceled and will not renew. If you have an unpaid bill, we still charge your card for it.";

  async function lineAfter(end: (billing: ReturnType<typeof fakeBillingProvider>, sessionId: string) => Promise<unknown>) {
    const billing = fakeBillingProvider({ now: () => NOW });
    billing.onEvent(async () => {});
    const { sessionId } = await billing.createCheckoutSession({ tenantSlug: "fixture-cancel-lines", tier: "foundation" });
    await billing.completeCheckout(sessionId);
    await billing.failPayment(sessionId);
    await end(billing, sessionId);
    const record: SubscriptionRecord = { ...emptySubscription("fixture-cancel-lines"), state: "canceled", activeSessionId: sessionId };
    const letGo = await lastBillLetGoOf(record.slug, { env: {}, loadRecord: async () => record, controls: () => billing.subscriptions });
    return accountModel(record, null, NOW, undefined, undefined, TZ, letGo).line;
  }

  it("every retry failed and that ended the plan: no word of a charge", async () => {
    expect(await lineAfter((b, id) => b.exhaustRetries(id))).toBe(LET_GO);
  });

  it("any other end, or another bill still waiting, keeps the usual line", async () => {
    expect(await lineAfter((b, id) => b.subscriptions.cancel({ sessionId: id, timing: "immediately" }))).toBe(USUAL);
    expect(await lineAfter((b, id) => b.subscriptions.cancel({ sessionId: id, timing: "at_period_end" }).then(() => b.reachPeriodEnd(id)))).toBe(USUAL);
    expect(await lineAfter((b, id) => b.exhaustRetries(id).then(() => b.stageInvoices(id, { separateBills: [2500] })))).toBe(USUAL);
  });

  it("no session or a failed read keeps the usual line", async () => {
    const record = emptySubscription("fixture-cancel-lines");
    const none = { env: {}, loadRecord: async () => record, controls: () => { throw new Error("not used"); } };
    expect(await lastBillLetGoOf(record.slug, none)).toBe(false);
    expect(await lastBillLetGoOf(record.slug, { ...none, loadRecord: async () => Promise.reject(new Error("store down")) })).toBe(false);
    expect(accountModel({ ...record, state: "canceled" }, null, NOW).line).toBe(USUAL);
  });
});
