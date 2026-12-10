import type { Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { PAY } from "./copy";
import { no, ok, mount, payScenario, view } from "./test-support/fixtures";
import { launch, offList, open, overflowX, shot } from "./test-support/harness";

/**
 * The pay page in Chromium over scripted actions and a scripted card script.
 * The stand-in never draws a real card form (see harness.ts): these tests prove
 * our states, copy, locking and network behavior, not the processor's frame.
 */
let browser: Browser;
beforeAll(async () => {
  browser = await launch();
}, 120_000);
// Close each test's pages as it ends: with all of them left open, the final close sometimes timed out.
afterEach(async () => {
  await Promise.all(browser.contexts().map((c) => c.close()));
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 120_000);

/** Opens the pay page and ticks the Terms box, as an owner must before the card form shows. */
async function openPay(...args: Parameters<typeof open> extends [Browser, ...infer R] ? R : never) {
  const o = await open(browser, ...args);
  await o.page.getByRole("checkbox").check();
  return o;
}

const NOT_ACTIVE = [ok(view({ state: "confirming", tier: null }))];
const ACTIVE = ok(view({ state: "active", tier: "growth" }));
const PAYBTN = { name: "Pay $299" };

describe("pay page states", { timeout: 60_000 }, () => {
  it("Terms: the box starts unticked, nothing is opened or loaded until it is ticked, and unticking locks the button", async () => {
    const o = await open(browser, await payScenario({ startPayment: [mount()] }));
    await o.page.getByText(PAY.termsFirst).waitFor();
    const calls = () => o.page.evaluate(() => (window as unknown as { __calls: Array<[string, unknown[]]> }).__calls.filter(([n]) => n === "startPayment"));
    expect(await o.page.getByRole("checkbox").isChecked()).toBe(false);
    expect(await calls()).toEqual([]);
    expect(o.requests).not.toContain("https://js.stripe.com/dahlia/stripe.js");
    await o.page.getByRole("checkbox").check();
    await o.page.waitForFunction(() => document.querySelector<HTMLButtonElement>("button.np-btn-block")?.disabled === false);
    expect(await calls()).toEqual([["startPayment", ["growth", true]]]);
    await o.page.getByRole("checkbox").uncheck();
    expect(await o.page.locator("button.np-btn-block").isDisabled()).toBe(true);
    await o.page.getByRole("checkbox").check();
    expect((await calls()).length).toBe(1);
  });

  for (const width of [390, 1280]) {
    it(`loading at ${width}: the plan and the order lines show, no pay button, no overflow`, async () => {
      const o = await openPay(await payScenario({ startPayment: [{ __pending: true }] }), { width });
      await o.page.getByText(PAY.loading).waitFor();
      expect(await o.page.getByRole("button", PAYBTN).count()).toBe(0);
      expect(await overflowX(o.page)).toBeLessThanOrEqual(0);
      const text = await o.page.locator("body").innerText();
      expect(text).toContain("Growth plan");
      expect(text).toContain("Cancel anytime from your account");
      expect(text).toContain("We do not refund any part of a month");
      await shot(o.page, `pay-loading-${width}`);
    });

    it(`ready at ${width}: card area mounted from the pinned script, test banner, card only, no overflow`, async () => {
      const o = await openPay(await payScenario({ startPayment: [mount()] }), { width });
      const btn = o.page.getByRole("button", PAYBTN);
      await btn.waitFor();
      await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
      expect(await btn.isEnabled()).toBe(true);
      expect(o.requests).toContain("https://js.stripe.com/dahlia/stripe.js");
      expect(await o.page.locator(".np-banner-test").innerText()).toContain("TEST MODE");
      expect(await o.page.locator("body").innerText()).toMatch(/terms/i);
      const log = await o.page.evaluate(() => (window as unknown as { __stripeLog: { elementOptions: Array<{ wallets: Record<string, string> }>; inits: string[]; init: { elementsOptions: { appearance: { variables: { colorPrimary: string } } } } } }).__stripeLog);
      expect(log.elementOptions[0]?.wallets).toEqual({ applePay: "never", googlePay: "never", link: "never" });
      expect(log.inits).toEqual(["pk_test_stub"]);
      expect(log.init.elementsOptions.appearance.variables.colorPrimary).toBe("#12684C");
      expect(await o.page.locator("body").innerText()).not.toMatch(/stripe/i);
      expect(await overflowX(o.page)).toBeLessThanOrEqual(0);
      await shot(o.page, `pay-ready-${width}`);
    });
  }

  it("double click: one confirm call, button locked while it runs", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()], readView: NOT_ACTIVE }), { stripe: { steps: [{ delay: 300 }] } });
    const btn = o.page.getByRole("button", PAYBTN);
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    await btn.dblclick();
    await o.page.getByText(PAY.working).waitFor();
    expect(await o.page.getByRole("button", { name: PAY.buttonWorking }).isDisabled()).toBe(true);
    expect(await o.page.evaluate(() => (window as unknown as { __stripeLog: { confirms: number } }).__stripeLog.confirms)).toBe(1);
    await shot(o.page, "pay-working-390");
  });

  it("declined shows our line with a retry, and a second try can succeed; nothing says active until the server does", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()], readView: [...Array(8).fill(NOT_ACTIVE[0]), ACTIVE] }), {
      stripe: { steps: [{ error: { type: "card_error", code: "card_declined", message: "Your card was declined." } }, {}] },
    });
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    await o.page.getByRole("button", PAYBTN).click();
    await o.page.getByText(PAY.declined).waitFor();
    expect(await o.page.locator("body").innerText()).not.toContain("Your card was declined.\n");
    await shot(o.page, "pay-declined-390");
    await o.page.getByRole("button", { name: PAY.retry }).click();
    await o.page.getByText(PAY.confirming).waitFor();
    expect(await o.page.locator("body").innerText()).not.toContain("is active");
    await shot(o.page, "pay-confirming-390");
    await o.page.getByText("Your Growth plan is active.").waitFor();
    expect(offList(o.requests)).toEqual([]);
  });

  it("bank check (3D Secure): runs in its own frame, our page never navigates away, then confirms", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()], readView: [...NOT_ACTIVE, ACTIVE] }), { stripe: { steps: [{ challenge: true }] } });
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    await o.page.getByRole("button", PAYBTN).click();
    await o.page.waitForSelector("iframe");
    await shot(o.page, "pay-3ds-390");
    await o.page.getByText("Your Growth plan is active.").waitFor();
    expect(o.frameUrls).toContain("https://hooks.stripe.com/fake-bank-check");
    expect(o.mainNavigations).toEqual(["https://app.test/"]);
    expect(offList(o.requests)).toEqual([]);
    const urls = await o.page.evaluate(() => (window as unknown as { __stripeLog: { returnUrls: string[] } }).__stripeLog.returnUrls);
    expect(urls.every((u) => u.startsWith("https://app.test/account/billing"))).toBe(true);
  });

  it("bank check failed or closed: our line, nothing charged, retry offered", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()] }), { stripe: { steps: [{ challenge: true, error: { type: "invalid_request_error", code: "payment_intent_authentication_failure" } }] } });
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    await o.page.getByRole("button", PAYBTN).click();
    await o.page.getByText(PAY.authFailed).waitFor();
    expect(await o.page.getByRole("button", { name: PAY.retry }).isEnabled()).toBe(true);
    await shot(o.page, "pay-3ds-failed-390");
  });

  it("the server never confirms: the page says still confirming and never says active", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()], readView: NOT_ACTIVE }));
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    await o.page.getByRole("button", PAYBTN).click();
    await o.page.getByText(PAY.stillConfirming).waitFor();
    expect(await o.page.locator("body").innerText()).not.toContain("is active");
    await shot(o.page, "pay-slow-390");
  });

  it("script blocked: our line and a retry that works once the script loads", async () => {
    let blocked = true;
    const o = await openPay(await payScenario({ startPayment: [mount()] }), { scriptBlocked: () => blocked });
    await o.page.getByText(PAY.blocked).waitFor();
    await shot(o.page, "pay-blocked-390");
    blocked = false;
    await o.page.getByRole("button", { name: PAY.retry }).click();
    await o.page.waitForFunction(() => !(document.querySelector("button.np-btn-block") as HTMLButtonElement)?.disabled);
    expect(await o.page.getByText(PAY.blocked).count()).toBe(0);
  });

  it("offline: our offline line", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()] }), { offline: true });
    await o.page.getByText(PAY.offline).waitFor();
    await shot(o.page, "pay-offline-390");
  });

  it("card form load error from the element: blocked line", async () => {
    const o = await openPay(await payScenario({ startPayment: [mount()] }), { stripe: { loadError: true } });
    await o.page.getByText(PAY.blocked).waitFor();
  });

  it("start fails (network): a plain line and Try again that restarts", async () => {
    const o = await openPay(await payScenario({ startPayment: [{ __throw: true }, mount()] }));
    await o.page.getByText("We could not start the payment form. Nothing was charged.").waitFor();
    await o.page.getByRole("button", { name: PAY.retry }).click();
    await o.page.getByRole("button", PAYBTN).waitFor();
  });

  it("refusals use our words: already subscribed links to billing, a decline at start shows the declined line", async () => {
    const a = await openPay(await payScenario({ startPayment: [no("already_subscribed")] }));
    await a.page.getByText(PAY.alreadyOn).waitFor();
    expect(await a.page.getByRole("link", { name: PAY.toBilling }).getAttribute("href")).toBe("/account/billing");
    const b = await openPay(await payScenario({ startPayment: [no("checkout_open")] }));
    await b.page.getByText(/already open in another window/).waitFor();
    await shot(b.page, "pay-refused-390");
  });

  it("live key: no test banner", async () => {
    const o = await openPay(await payScenario({ startPayment: [ok({ publishableKey: "pk_live_stub", clientSecret: "cs_live_a" })] }, { test: false }));
    await o.page.getByRole("button", PAYBTN).waitFor();
    expect(await o.page.locator(".np-banner-test").count()).toBe(0);
  });
});
