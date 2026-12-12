import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { BILLING, PAY } from "./copy";
import { billingScenario, mount, no, ok, view } from "./test-support/fixtures";
import { launch, offList, open, overflowX, shot } from "./test-support/harness";

/** The billing page in Chromium over scripted actions. The card form is the stand-in described in harness.ts. */
let browser: Browser;
beforeAll(async () => {
  browser = await launch();
}, 60_000);
afterEach(async () => {
  await Promise.all(browser.contexts().map((c) => c.close()));
}, 30_000);
// Closing Chromium has taken over 20 s on a loaded machine, and the 30 s hook limit failed a file whose
// tests had all passed. Every assertion is done by now: wait 10 s, then let the process exit take it down.
afterAll(async () => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([browser?.close(), new Promise((resolve) => (timer = setTimeout(resolve, 10_000)))]);
  clearTimeout(timer);
}, 30_000);

const calls = (page: Page) => page.evaluate(() => window.__calls.map((c) => c[0]));
const text = (page: Page) => page.locator("body").innerText();
const btn = (page: Page, name: string | RegExp) => page.getByRole("button", { name });
const READY = () => !(document.querySelector(".card-box ~ div button, form button[type=submit]") as HTMLButtonElement | null)?.disabled;
const SETUP = () => mount("seti_test_a_secret_b");
const PAYSEC = () => mount("pi_test_a_secret_b");
// A server reply the test sends itself, so "not yet" can be checked without racing the page's 20 ms poll.
const held = <T>(reply: T) => ({ ...reply, __held: true });
const askedAndWaiting = (page: Page) => page.waitForFunction(() => window.__held.length === 1);
const answer = (page: Page, instead?: unknown) => page.evaluate((r) => window.__held.splice(0).forEach((send) => send(r)), instead);
const PREVIEW_UP = ok({ from: "foundation", to: "growth", direction: "upgrade", chargeNowCents: 7500, creditCents: 0, currency: "usd", prorationDate: "2026-12-01T00:00:00.000Z" });
const PREVIEW_DOWN = ok({ from: "growth", to: "foundation", direction: "downgrade", chargeNowCents: 0, creditCents: 4000, currency: "usd", prorationDate: "2026-12-01T00:00:00.000Z" });

describe("billing page", { timeout: 20_000 }, () => {
  for (const width of [390, 1280]) {
    it(`active at ${width}: plan, next charge, card on file, change and cancel, no overflow, no processor name`, async () => {
      const o = await open(browser, billingScenario(view()), { width });
      await o.page.getByText("Foundation, $149 a month").waitFor();
      const t = await text(o.page);
      expect(t).toContain("Next charge: December 24, 2026, $149");
      expect(t).toContain("Visa ending 4242, expires 04/2029");
      expect(t).toContain("TEST MODE");
      expect(t).not.toMatch(/stripe/i);
      expect(await btn(o.page, "Update card").count()).toBe(1);
      expect(await btn(o.page, "Cancel my plan").count()).toBe(1);
      expect(await overflowX(o.page)).toBeLessThanOrEqual(0);
      await shot(o.page, `billing-active-${width}`);
    });
  }

  it("live account: no test banner", async () => {
    const o = await open(browser, billingScenario(view({ test: false })));
    await o.page.getByText("Foundation, $149 a month").waitFor();
    expect(await o.page.locator(".np-banner-test").count()).toBe(0);
  });

  it("none and canceled: plain states with a way to start a plan", async () => {
    const a = await open(browser, billingScenario(view({ state: "none", tier: null, card: null })), { width: 390 });
    await a.page.getByText(BILLING.noPlan).waitFor();
    await shot(a.page, "billing-none-390");
    const b = await open(browser, billingScenario(view({ state: "canceled", tier: null })), { width: 390 });
    await b.page.getByText(BILLING.canceled).waitFor();
    expect(await b.page.getByRole("link", { name: BILLING.startAgain }).getAttribute("href")).toBe("/account#plans");
    await shot(b.page, "billing-canceled-390");
  });

  it("past due: notice with the amount, Pay now opens the card form, success waits for the server's word", async () => {
    const v = view({ state: "past_due", amountDueCents: 14900 });
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [PAYSEC()], readView: [ok(v), ok(v), held(ok(view()))] }), { width: 390 });
    await o.page.getByText(/Your last payment did not go through. \$149.00 is due/).waitFor();
    await shot(o.page, "billing-past-due-390");
    await btn(o.page, "Pay now").click();
    await o.page.getByText(/Card form placeholder/).waitFor();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await askedAndWaiting(o.page);
    expect(await text(o.page)).not.toContain(BILLING.payConfirmed);
    await answer(o.page);
    await o.page.getByText(BILLING.payConfirmed).waitFor();
    expect(await calls(o.page)).toContain("startPastDuePayment");
  });

  it("past due, server slow: says confirming, never says the plan is active", async () => {
    const v = view({ state: "past_due", amountDueCents: 14900 });
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [PAYSEC()], readView: [ok(v)] }));
    await btn(o.page, "Pay now").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await o.page.getByText(BILLING.payConfirming).waitFor();
    expect(await text(o.page)).not.toContain(BILLING.payConfirmed);
  });

  it("past due, not recorded within the wait: Pay now never comes back and the page keeps checking", async () => {
    const v = view({ state: "past_due", amountDueCents: 14900 });
    // A 40 ms wait is 9 reads, so the 10th is past it.
    const scenario = billingScenario(v, { startPastDuePayment: [PAYSEC()], readView: [...Array(9).fill(ok(v)), held(ok(v))] });
    const o = await open(browser, { ...scenario, props: { ...scenario.props, pollMs: 5, pollMaxMs: 40 } }, { width: 390 });
    await btn(o.page, "Pay now").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await askedAndWaiting(o.page);
    await answer(o.page);
    // Either the page asks again, or it has put Pay now back.
    await o.page.waitForFunction(() => window.__held.length === 1 || [...document.querySelectorAll("button")].some((b) => b.textContent === "Pay now"));
    expect(await btn(o.page, "Pay now").count()).toBe(0);
    await askedAndWaiting(o.page);
    const t = await text(o.page);
    expect(t).toContain(BILLING.payConfirming);
    expect(t).not.toContain("Payment due");
    await shot(o.page, "billing-past-due-waiting-390");
    await answer(o.page, ok(view()));
    await o.page.getByText(BILLING.payConfirmed).waitFor();
    expect(await text(o.page)).not.toContain(BILLING.payConfirming);
  });

  const due = (paymentPending: boolean) => view({ state: "past_due", amountDueCents: 14900, paymentPending });

  it("past due, reloaded while the payment is pending: the waiting line, no Pay now, until the server records it (#643)", async () => {
    const o = await open(browser, billingScenario(due(true), { readView: [held(ok(view()))] }));
    await o.page.getByText(BILLING.payConfirming).waitFor();
    expect(await btn(o.page, "Pay now").count()).toBe(0);
    expect(await text(o.page)).not.toContain("Payment due");
    await askedAndWaiting(o.page);
    await answer(o.page);
    await o.page.getByText(BILLING.payConfirmed).waitFor();
    expect(await calls(o.page)).not.toContain("startPastDuePayment");
  });

  it("past due, the pending payment is rejected: Pay now comes back (#643)", async () => {
    const o = await open(browser, billingScenario(due(true), { readView: [held(ok(due(false)))] }));
    await askedAndWaiting(o.page);
    expect(await btn(o.page, "Pay now").count()).toBe(0);
    await answer(o.page);
    await btn(o.page, "Pay now").waitFor();
    const t = await text(o.page);
    expect(t).not.toContain(BILLING.payConfirming);
    expect(t).not.toContain(BILLING.payConfirmed);
  });

  it("past due, another window already sent the payment: no form and no error, just the waiting line (#643)", async () => {
    const v = due(false);
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [no("payment_pending")], readView: [held(ok(due(true)))] }));
    await btn(o.page, "Pay now").click();
    await o.page.getByText(BILLING.payConfirming).waitFor();
    expect(await btn(o.page, "Pay now").count()).toBe(0);
    expect(await o.page.getByRole("alert").count()).toBe(0);
  });

  const SECOND = { type: "invalid_request_error", code: "payment_intent_unexpected_state" };
  it.each(["processing", "succeeded"])("past due, a second attempt refused while the first is %s: never says nothing was charged (#643)", async (status) => {
    const v = due(false);
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [PAYSEC()], readView: [held(ok(due(true)))] }), { stripe: { steps: [{ error: { ...SECOND, payment_intent: { status } } }] } });
    await btn(o.page, "Pay now").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await o.page.getByText(BILLING.payConfirming).waitFor();
    expect(await text(o.page)).not.toMatch(/nothing was (charged|changed)/i);
  });

  it("past due, a confirm with an unknown outcome: says to check before trying again (#643)", async () => {
    const v = due(false);
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [PAYSEC()] }), { stripe: { steps: [{ error: { type: "api_connection_error" } }] } });
    await btn(o.page, "Pay now").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await o.page.getByText(PAY.unknownFailure).waitFor();
    expect(await text(o.page)).not.toMatch(/nothing was (charged|changed)/i);
  });

  it("past due, bank still answering: nothing can pull the pay form away and offer Pay now again", async () => {
    const v = view({ state: "past_due", amountDueCents: 14900 });
    const o = await open(browser, billingScenario(v, { startPastDuePayment: [PAYSEC()] }), { stripe: { steps: [{ delay: 60_000 }] } });
    await btn(o.page, "Pay now").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, "Pay $149.00").click();
    await o.page.getByText(BILLING.cardWorking).waitFor();
    expect(await btn(o.page, "Update card").isDisabled()).toBe(true);
    expect(await btn(o.page, "Pay now").count()).toBe(0);
  });

  it("change plan: the charge is shown before anything changes, then confirm waits for the server", async () => {
    const after = view({ tier: "growth" });
    const o = await open(browser, billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [ok({ kind: "done" })], readView: [ok(view()), ok(after)] }), { width: 390 });
    await btn(o.page, /Switch to Growth/).click();
    await o.page.getByText(/Today we charge \$75.00/).waitFor();
    expect(await calls(o.page)).not.toContain("changePlan");
    await shot(o.page, "billing-change-preview-390");
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.changeConfirmed("Growth")).waitFor();
    expect(await o.page.getByText("Growth, $299 a month").count()).toBe(1);
  });

  it("downgrade shows the credit and the feature note; keeping the plan backs out without a change", async () => {
    const v = view({ tier: "growth", planTargets: ["foundation"] });
    const o = await open(browser, billingScenario(v, { previewPlan: [PREVIEW_DOWN] }));
    await btn(o.page, /Switch to Foundation/).click();
    await o.page.getByText(/\$40.00 for the unused part of this month becomes a credit/).waitFor();
    await o.page.getByText(BILLING.downgradeNote).waitFor();
    await btn(o.page, BILLING.keepPlan).click();
    await btn(o.page, /Switch to Foundation/).waitFor();
    expect(await calls(o.page)).not.toContain("changePlan");
  });

  it("preview expired: a new price is shown with the expired line, nothing changed", async () => {
    const o = await open(browser, billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [no("preview_expired")] }));
    await btn(o.page, /Switch to Growth/).click();
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.previewExpired).waitFor();
    expect((await calls(o.page)).filter((c) => c === "previewPlan").length).toBe(2);
    expect(await btn(o.page, "Change to Growth").isEnabled()).toBe(true);
    await shot(o.page, "billing-preview-expired-390");
  });

  it("change needs a bank check: runs in a frame, our page stays put, then the server confirms", async () => {
    const after = view({ tier: "growth" });
    const o = await open(
      browser,
      billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [ok({ kind: "needs_action", mount: { publishableKey: "pk_test_stub", clientSecret: "pi_test_a_secret_b" } })], readView: [ok(view()), ok(after)] }),
      { stripe: { steps: [{ challenge: true }] } },
    );
    await btn(o.page, /Switch to Growth/).click();
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.changeConfirmed("Growth")).waitFor();
    expect(o.frameUrls).toContain("https://hooks.stripe.com/fake-bank-check");
    expect(o.mainNavigations).toEqual(["https://app.test/"]);
    expect(offList(o.requests)).toEqual([]);
  });

  it("change bank check failed: plan unchanged, our line", async () => {
    const o = await open(
      browser,
      billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [ok({ kind: "needs_action", mount: { publishableKey: "pk_test_stub", clientSecret: "pi_test_a_secret_b" } })] }),
      { stripe: { steps: [{ error: { type: "invalid_request_error", code: "payment_intent_authentication_failure" } }] } },
    );
    await btn(o.page, /Switch to Growth/).click();
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.changeAuthFailed).waitFor();
    expect(await text(o.page)).not.toContain(BILLING.changeConfirmed("Growth"));
  });

  it("change declined at the server: plan unchanged, our line", async () => {
    const o = await open(browser, billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [no("card_declined")] }));
    await btn(o.page, /Switch to Growth/).click();
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.changeDeclined).waitFor();
  });

  it("change confirm double click: one changePlan call", async () => {
    const o = await open(browser, billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [{ ...ok({ kind: "done" }), __delay: 200 }], readView: [{ __pending: true }] }));
    await btn(o.page, /Switch to Growth/).click();
    // Both clicks in one task, before the button can redraw as disabled: only the guard is left to stop the second.
    await btn(o.page, "Change to Growth").evaluate((el: HTMLButtonElement) => {
      el.click();
      el.click();
    });
    await o.page.getByText(BILLING.changeConfirming).waitFor();
    expect((await calls(o.page)).filter((c) => c === "changePlan").length).toBe(1);
  });

  it("change never confirmed: says still confirming, never says the new plan is on", async () => {
    const o = await open(browser, billingScenario(view(), { previewPlan: [PREVIEW_UP], changePlan: [ok({ kind: "done" })], readView: [ok(view())] }));
    await btn(o.page, /Switch to Growth/).click();
    await btn(o.page, "Change to Growth").click();
    await o.page.getByText(BILLING.stillConfirming).waitFor();
    expect(await text(o.page)).not.toContain(BILLING.changeConfirmed("Growth"));
  });

  it("cancel: states the end date, offers an equal-weight keep, then shows the end and an undo", async () => {
    const end = "2026-12-24T12:00:00.000Z";
    const o = await open(browser, billingScenario(view(), { cancelPlan: [ok({ cancelAt: end })] }), { width: 390 });
    await btn(o.page, "Cancel my plan").click();
    await o.page.getByText(/run until December 24, 2026/).waitFor();
    expect(await text(o.page)).toContain("We do not refund any part of a month you already paid for.");
    const yes = await btn(o.page, BILLING.cancelConfirm).getAttribute("class");
    const keep = await btn(o.page, BILLING.cancelKeep).getAttribute("class");
    expect(yes).toBe(keep);
    await shot(o.page, "billing-cancel-ask-390");
    await btn(o.page, BILLING.cancelConfirm).click();
    await o.page.getByText(BILLING.cancelDone("December 24, 2026")).waitFor();
    await o.page.getByText(BILLING.endsOn("December 24, 2026")).waitFor();
    expect(await btn(o.page, "Cancel my plan").count()).toBe(0);
    await shot(o.page, "billing-canceling-390");
  });

  it("cancel: keep backs out without calling the server; a refusal is shown in our words", async () => {
    const a = await open(browser, billingScenario(view()));
    await btn(a.page, "Cancel my plan").click();
    await btn(a.page, BILLING.cancelKeep).click();
    expect(await calls(a.page)).not.toContain("cancelPlan");
    const b = await open(browser, billingScenario(view(), { cancelPlan: [no("unavailable")] }));
    await btn(b.page, "Cancel my plan").click();
    await btn(b.page, BILLING.cancelConfirm).click();
    await b.page.getByText(BILLING.tryLater).waitFor();
    expect(await btn(b.page, "Cancel my plan").count()).toBe(0);
    expect(await text(b.page)).not.toContain("is set to end");
  });

  it("undo cancel while scheduled: plan continues and the next charge date returns", async () => {
    const v = view({ cancelAt: "2026-12-24T12:00:00.000Z" });
    const o = await open(browser, billingScenario(v, { undoCancel: [ok({ nextChargeAt: "2026-12-24T12:00:00.000Z" })] }));
    await o.page.getByText(BILLING.endsOn("December 24, 2026")).waitFor();
    await btn(o.page, BILLING.undoCancel).click();
    await o.page.getByText(BILLING.undoDone("December 24, 2026")).waitFor();
    expect(await btn(o.page, "Cancel my plan").count()).toBe(1);
  });

  it("update card: saved and server settled shows the new card line", async () => {
    const after = view({ card: { brand: "mastercard", last4: "4444", expMonth: 1, expYear: 2030 } });
    const o = await open(browser, billingScenario(view(), { startCardUpdate: [SETUP()], finishCardUpdate: [ok({ settled: true })], readView: [ok(after)] }), { width: 390 });
    await btn(o.page, "Update card").click();
    await o.page.getByText(/Card form placeholder/).waitFor();
    await shot(o.page, "billing-update-card-390");
    await o.page.waitForFunction(READY);
    await btn(o.page, BILLING.saveCard).click();
    await o.page.getByText(BILLING.cardSettled).waitFor();
    await o.page.getByText("Mastercard ending 4444, expires 01/2030").waitFor();
  });

  it("update card: not settled yet says pending and keeps the old card line", async () => {
    const o = await open(browser, billingScenario(view(), { startCardUpdate: [SETUP()], finishCardUpdate: [ok({ settled: false })] }));
    await btn(o.page, "Update card").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, BILLING.saveCard).click();
    await o.page.getByText(BILLING.cardPending).waitFor();
    const t = await text(o.page);
    expect(t).toContain("Visa ending 4242");
    expect(t).not.toContain(BILLING.cardSettled);
  });

  it("update card declined: our line, old card unchanged", async () => {
    const o = await open(browser, billingScenario(view(), { startCardUpdate: [SETUP()] }), { stripe: { steps: [{ error: { type: "card_error", code: "card_declined" } }] } });
    await btn(o.page, "Update card").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, BILLING.saveCard).click();
    await o.page.getByText(BILLING.declined).waitFor();
    expect(await text(o.page)).toContain("Visa ending 4242");
  });

  it("confirming: the page checks on its own and shows the plan once the server records it", async () => {
    const o = await open(browser, billingScenario(view({ state: "confirming", tier: null }), { readView: [...Array(8).fill(ok(view({ state: "confirming", tier: null }))), held(ok(view()))] }), { width: 390 });
    await o.page.getByText(BILLING.confirming).waitFor();
    expect(await text(o.page)).not.toContain("Foundation, $149");
    await shot(o.page, "billing-confirming-390");
    await askedAndWaiting(o.page);
    await answer(o.page);
    await o.page.getByText("Foundation, $149 a month").waitFor();
  });

  it("confirming that never lands: still confirming, no plan claimed", async () => {
    const v = view({ state: "confirming", tier: null });
    const o = await open(browser, billingScenario(v, { readView: [ok(v)] }));
    await o.page.getByText(BILLING.stillConfirming).waitFor();
    expect(await text(o.page)).not.toContain("Foundation, $149");
  });

  it("card form script blocked: our line", async () => {
    const o = await open(browser, billingScenario(view(), { startCardUpdate: [SETUP()] }), { scriptBlocked: () => true });
    await btn(o.page, "Update card").click();
    await o.page.getByText(BILLING.blocked).waitFor();
    await shot(o.page, "billing-blocked-390");
  });

  it("no request leaves the allow list across a full session", async () => {
    const o = await open(browser, billingScenario(view(), { startCardUpdate: [SETUP()], finishCardUpdate: [ok({ settled: true })], readView: [ok(view())] }));
    await btn(o.page, "Update card").click();
    await o.page.waitForFunction(READY);
    await btn(o.page, BILLING.saveCard).click();
    await o.page.getByText(BILLING.cardSettled).waitFor();
    expect(offList(o.requests)).toEqual([]);
    expect(o.mainNavigations).toEqual(["https://app.test/"]);
  });
});
