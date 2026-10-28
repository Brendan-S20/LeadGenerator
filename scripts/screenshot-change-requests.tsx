/**
 * Visual proof for issue #63: Growth and Command change request turnaround.
 * Renders the same presentational components the pages render (the /account
 * change request card, the /ops queue, and the needs-attention group) against
 * a fixed clock and seeded rows, with the real CSS, and shoots each at 1280
 * and 390. No server, no store, no email.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-change-requests.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { ACCOUNT_CSS } from "@/app/control/account/view";
import { ChangeRequestsSection } from "@/app/control/account/change-requests";
import { ChangeRequestQueue } from "@/app/control/ops/change-requests/queue-view";
import { DASHBOARD_CSS, NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, changeRequestDueState } from "@/app/_lib/change-requests/allowance";
import { changeRequestsGroup, type DashboardView } from "@/app/_lib/ops/dashboard";
import type { OpsChangeRequestRow } from "@/app/_lib/ops/change-requests";
import type { OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import type { ChangeRequestRow } from "@/lib/providers/db";
import type { TierId } from "@/lib/providers/billing";

const OUT = "out/screenshots/change-requests";
mkdirSync(OUT, { recursive: true });

// Monday 2026-10-26, 16:00 UTC.
const NOW = new Date("2026-10-26T16:00:00.000Z");

function row(id: string, slug: string, summary: string, pagePath: string, requestedAt: string, status: ChangeRequestRow["status"], detail: string | null = null): ChangeRequestRow {
  return { id, slug, requestedBy: "acct_x", summary, pagePath, detail, status, requestedAt, statusChangedAt: null, createdAt: requestedAt };
}

const ownerView: OwnerChangeRequestView = {
  tier: "growth",
  allowance: CHANGE_REQUEST_ALLOWANCE.growth,
  used: 2,
  periodLabel: "2026-10",
  rows: [
    { ...row("1", "gamma-hvac", "Add the new service area towns", "/service-areas", "2026-10-22T14:00:00.000Z", "in_progress"), dueAt: businessDayDueDate(new Date("2026-10-22T14:00:00.000Z"), "growth").toISOString() },
    { ...row("2", "gamma-hvac", "Update Saturday hours to 8 to noon", "/", "2026-10-06T14:00:00.000Z", "done"), dueAt: null },
  ],
};

const tiers: Readonly<Record<string, TierId>> = { "gamma-hvac": "growth", "delta-electric": "command", "vandenberg-roofing": "foundation" };
const seeded: ChangeRequestRow[] = [
  row("a", "vandenberg-roofing", "Swap the hero photo", "/", "2026-10-21T13:00:00.000Z", "received"),
  row("b", "gamma-hvac", "Add the new service area towns", "/service-areas", "2026-10-22T14:00:00.000Z", "in_progress", "Add Ada, Cascade and Lowell."),
  row("c", "delta-electric", "Change the phone number", "/contact", "2026-10-22T15:00:00.000Z", "received"),
  row("d", "delta-electric", "Add panel upgrades to services", "/services", "2026-10-26T13:00:00.000Z", "received"),
];
const queue: OpsChangeRequestRow[] = seeded
  .map((request) => {
    const due = businessDayDueDate(new Date(request.requestedAt), tiers[request.slug] ?? "foundation");
    return { request, dueAt: due.toISOString(), dueState: changeRequestDueState(due, NOW) };
  })
  .sort((a, b) => a.dueAt.localeCompare(b.dueAt));

const noop = async () => {};

function doc(title: string, css: string, bodyHtml: string, ops: boolean): string {
  const body = ops ? `<div class="ops">${bodyHtml}</div>` : bodyHtml;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${ops ? OPS_CSS : ""}${css}</style></head><body class="np">${body}</body></html>`;
}

async function main(): Promise<void> {
  const group = await changeRequestsGroup(async () => queue, NOW);
  const empty = { modeled: true, rows: [] };
  const dashboard = {
    needsAttention: {
      stockPending: { modeled: false, rows: [] },
      ownerPending: empty,
      qaFailed: empty,
      lifecycle: empty,
      rebuiltNotices: empty,
      ownerLedger: empty,
      stockTakedown: empty,
      changeRequests: group,
      unnotified: empty,
      total: group.rows.length,
    },
  } as unknown as DashboardView;

  const account = renderToStaticMarkup(
    <main className="account np-container-narrow">
      <ChangeRequestsSection view={ownerView} submitAction={noop} />
    </main>,
  );
  const ops = renderToStaticMarkup(<ChangeRequestQueue rows={queue} csrf="screenshot" />);
  const attention = renderToStaticMarkup(
    <main>
      <NeedsAttention view={dashboard} />
    </main>,
  );

  writeFileSync(join(OUT, "account.html"), doc("Account", ACCOUNT_CSS, account, false), "utf8");
  writeFileSync(join(OUT, "ops-queue.html"), doc("Change requests", "", ops, true), "utf8");
  writeFileSync(join(OUT, "ops-attention.html"), doc("Needs attention", DASHBOARD_CSS, attention, true), "utf8");

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  for (const name of ["account", "ops-queue", "ops-attention"]) {
    await page.goto(`file://${join(process.cwd(), OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.screenshot({ path: `${OUT}/${name}-1280.png`, fullPage: true });
    const w1280 = await page.evaluate(() => document.documentElement.scrollWidth);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: `${OUT}/${name}-390.png`, fullPage: true });
    const w390 = await page.evaluate(() => document.documentElement.scrollWidth);
    console.log(`${name}: scrollWidth 390=${w390} 1280=${w1280}`);
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
