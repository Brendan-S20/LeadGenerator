/**
 * Visual proof for issue #62: the plan picker on /account in test mode with
 * every tier open, the "Change your plan" section on an active plan, and the
 * plan change confirm page (upgrade, downgrade, unavailable). Renders the real
 * views with the real CSS and the fake provider's own previews, then shoots
 * each at 390, 820, 1024 and 1440 with Playwright. Exits nonzero if any page scrolls
 * sideways. No network, no server, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-plan-change.tsx
 *
 * Writes .helm/screenshots/issue-62/<state>-<width>.png (checked in, PR #81)
 * and out/screenshots/plan-change/<state>.html (not checked in).
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeBillingProvider, tierById, type PlanChangePreview } from "@/lib/providers/billing";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { AccountView } from "@/app/control/account/view";
import { PlanChangeView } from "@/app/control/account/plan/view";

const OUT = "out/screenshots/plan-change";
const SHOTS = ".helm/screenshots/issue-62";
const WIDTHS = [390, 820, 1024, 1440] as const;
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
const noop = async () => {};

async function previews(): Promise<{ up: PlanChangePreview; down: PlanChangePreview }> {
  let now = new Date("2026-10-12T12:00:00.000Z");
  const billing = fakeBillingProvider({ now: () => now, logger: () => {} });
  billing.onEvent(() => {});
  const { sessionId } = await billing.createCheckoutSession({ tenantSlug: "vandenberg-roofing", tier: "growth" });
  await billing.completeCheckout(sessionId);
  now = new Date("2026-10-27T12:00:00.000Z");
  const up = await billing.subscriptions.previewPlanChange({ sessionId, tier: "command" });
  const down = await billing.subscriptions.previewPlanChange({ sessionId, tier: "foundation" });
  return { up, down };
}

function account(subscription: SubscriptionRecord, extra: Record<string, unknown>) {
  return (
    <AccountView
      businessName="Vandenberg Roofing"
      email="owner@vandenberg.example"
      subscription={subscription}
      previewLink={null}
      renewal={null}
      receiptRows={[]}
      statusView={{ state: subscription.state === "active" ? "active" : "claimed", line: subscription.state === "active" ? "Active on the Growth plan, in test mode." : "Choose a plan to publish your site.", canceledSiteLine: null, exportProfile: null, exportSite: null }}
      query={{}}
      cancelAction={noop}
      chooseTierAction={noop}
      updateCardAction={noop}
      {...extra}
    />
  );
}

async function main(): Promise<void> {
  const { up, down } = await previews();
  const claimed: SubscriptionRecord = { ...emptySubscription("vandenberg-roofing"), state: "claimed" };
  const active: SubscriptionRecord = { ...emptySubscription("vandenberg-roofing"), state: "active", tier: "growth", activeSessionId: up.sessionId, live: false };
  const shots: { name: string; node: React.ReactElement }[] = [
    { name: "01-account-choose-plan-test-mode", node: account(claimed, { tierSale: "every_tier" }) },
    { name: "02-account-change-plan-section", node: account(active, { planTargets: [tierById("foundation"), tierById("command")] }) },
    { name: "03-confirm-upgrade-growth-to-command", node: <PlanChangeView from={tierById("growth")} to={tierById("command")} preview={up} action={noop} /> },
    { name: "04-confirm-downgrade-growth-to-foundation", node: <PlanChangeView from={tierById("growth")} to={tierById("foundation")} preview={down} action={noop} /> },
    { name: "05-confirm-unavailable", node: <PlanChangeView from={tierById("growth")} to={tierById("command")} preview={null} action={noop} /> },
    { name: "06-confirm-preview-expired", node: <PlanChangeView from={tierById("growth")} to={tierById("command")} preview={up} action={noop} expired /> },
  ];
  for (const s of shots) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Plan change ${s.name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${renderToStaticMarkup(s.node)}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }
  console.log(`upgrade charge ${up.chargeNowCents} cents, downgrade credit ${down.creditCents} cents`);

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  for (const s of shots) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
