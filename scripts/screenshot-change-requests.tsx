/**
 * Visual proof for issue #63: the /account change request card with due dates
 * and the /ops change request queue sorted by due date with late flags. Renders
 * the same pure components the pages render against seeded rows, then shoots
 * them with Playwright at 390 and 1280.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-change-requests.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { ACCOUNT_CSS } from "@/app/control/account/view";
import { ChangeRequestsSection } from "@/app/control/account/change-requests";
import { ChangeRequestQueue } from "@/app/control/ops/change-requests/queue";
import { CHANGE_REQUEST_ALLOWANCE, businessDayDueDate, changeRequestUrgency } from "@/app/_lib/change-requests/allowance";
import type { OwnerChangeRequestRow, OwnerChangeRequestView } from "@/app/_lib/change-requests/store";
import type { OpsChangeRequestRow } from "@/app/_lib/ops/change-requests";
import type { ChangeRequestRow } from "@/lib/providers/db";
import type { TierId } from "@/lib/providers/billing";

const OUT = "out/screenshots/change-requests";
const SHOTS = "docs/screenshots/issue-63";
const WIDTHS = [390, 1280];
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const NOW = new Date("2026-10-19T16:00:00.000Z");
const noop = async () => {};

let n = 0;
function row(slug: string, summary: string, requestedAt: string, status: ChangeRequestRow["status"] = "received", detail: string | null = null): ChangeRequestRow {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
    slug,
    requestedBy: `acct_${slug}`,
    summary,
    pagePath: "/",
    detail,
    status,
    requestedAt,
    statusChangedAt: null,
    createdAt: requestedAt,
    closedByEditId: null,
  };
}

function ownerView(tier: TierId, rows: ChangeRequestRow[], used: number): OwnerChangeRequestView {
  return {
    tier,
    allowance: CHANGE_REQUEST_ALLOWANCE[tier],
    used,
    periodLabel: "2026-10",
    rows: rows.map(
      (r): OwnerChangeRequestRow => ({ ...r, dueAt: r.status === "done" ? null : businessDayDueDate(new Date(r.requestedAt), tier).toISOString() }),
    ),
  };
}

function opsRow(r: ChangeRequestRow, tier: TierId): OpsChangeRequestRow {
  const due = businessDayDueDate(new Date(r.requestedAt), tier);
  return { request: r, tier, dueAt: due.toISOString(), urgency: changeRequestUrgency(due, NOW), edits: [] };
}

async function main(): Promise<void> {
  const growth = ownerView(
    "growth",
    [row("vandenberg-roofing", "Add the new gutter guard service", "2026-10-16T15:00:00.000Z", "in_progress", "We started offering gutter guards this month.")],
    1,
  );
  const command = ownerView(
    "command",
    [
      row("vandenberg-roofing", "Update the hours on the contact page", "2026-10-16T15:00:00.000Z"),
      row("vandenberg-roofing", "Swap the hero line", "2026-10-13T15:00:00.000Z", "done"),
    ],
    2,
  );
  const queue = [
    opsRow(row("alpha-roofing", "Add the new gutter guard service", "2026-10-16T15:00:00.000Z"), "growth"),
    opsRow(row("charlie-hvac", "New photo on the about page", "2026-10-16T15:00:00.000Z"), "foundation"),
    opsRow(row("bravo-plumbing", "Update the hours on the contact page", "2026-10-16T15:00:00.000Z", "in_progress"), "command"),
    opsRow(row("bravo-plumbing", "Fix the service area list", "2026-10-13T15:00:00.000Z"), "command"),
  ].sort((a, b) => a.dueAt.localeCompare(b.dueAt));

  const css = `${PRODUCT_SURFACE_CSS}${ACCOUNT_CSS}`;
  const shots: { name: string; css: string; node: React.ReactElement }[] = [
    { name: "01-account-growth", css, node: <main className="account np-container-narrow"><ChangeRequestsSection view={growth} submitAction={noop} /></main> },
    { name: "02-account-command", css, node: <main className="account np-container-narrow"><ChangeRequestsSection view={command} submitAction={noop} /></main> },
    { name: "03-ops-queue", css: `${PRODUCT_SURFACE_CSS}${OPS_CSS}`, node: <div className="ops"><ChangeRequestQueue rows={queue} write csrf="x" /></div> },
  ];
  for (const s of shots) {
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Change requests ${s.name}</title><style>${s.css}</style></head><body class="np">${renderToStaticMarkup(s.node)}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }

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
