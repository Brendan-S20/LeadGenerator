/**
 * Visual proof for issue #63: the /account change request card for a Growth
 * owner (count left, due date on each open request), the /ops change request
 * queue (soonest due first, late and due-soon flagged), and the Needs
 * attention group on the /ops overview. Renders the real views with the real
 * CSS over the fake db, then shoots each at 390 and 1280 with Playwright.
 * Exits nonzero if any page scrolls sideways. No network, no server, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-change-requests.tsx
 *
 * Writes .helm/screenshots/issue-63/<state>-<width>.png (checked in)
 * and out/screenshots/change-requests/<state>.html (not checked in).
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import type { TierId } from "@/lib/providers/billing";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { ownerChangeRequestView } from "@/app/_lib/change-requests/store";
import { listOpenChangeRequests } from "@/app/_lib/ops/change-request-queue";
import { collectDashboard } from "@/app/_lib/ops/dashboard";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { DASHBOARD_CSS, NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import { ChangeRequestsQueue } from "@/app/control/ops/change-requests/view";
import { AccountView } from "@/app/control/account/view";
import { ChangeRequestsSection } from "@/app/control/account/change-requests";

const OUT = "out/screenshots/change-requests";
const SHOTS = ".helm/screenshots/issue-63";
const WIDTHS = [390, 1280] as const;
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });
const noop = async () => {};
// Wednesday Oct 21 2026, 2pm UTC.
const NOW = new Date("2026-10-21T14:00:00.000Z");

const TIERS: Record<string, TierId> = {
  "vandenberg-roofing": "growth",
  "lakeshore-plumbing": "command",
  "northside-hvac": "foundation",
  "harbor-electric": "growth",
};

async function seed() {
  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  if (!orgId) throw new Error("fake db has no North organization");
  for (const slug of Object.keys(TIERS)) await db.tenants.insert({ orgId, slug });
  const add = async (slug: string, summary: string, pagePath: string, at: string, detail: string | null = null) =>
    db.changeRequests.insert(slug, { requestedBy: "acct_owner", summary, pagePath, detail, requestedAt: new Date(at) });
  const done = await add("vandenberg-roofing", "Update the phone number in the header", "/", "2026-10-02T15:00:00.000Z");
  await db.changeRequests.updateStatus("vandenberg-roofing", done.id, "done", new Date("2026-10-05T15:00:00.000Z"));
  await add("vandenberg-roofing", "Add gutter guards to the services list", "/services", "2026-10-19T16:30:00.000Z", "We started offering these in September.");
  const prog = await add("lakeshore-plumbing", "Swap the hero photo for the new truck", "/", "2026-10-16T13:00:00.000Z");
  await db.changeRequests.updateStatus("lakeshore-plumbing", prog.id, "in_progress", new Date("2026-10-19T13:00:00.000Z"));
  await add("lakeshore-plumbing", "Add Saturday hours", "/contact", "2026-10-20T18:00:00.000Z");
  await add("northside-hvac", "Fix the spelling of Kalamazoo", "/areas/kalamazoo", "2026-10-20T12:00:00.000Z");
  await add("harbor-electric", "New photo on the about page", "/about", "2026-10-21T09:00:00.000Z");
  return db;
}

function doc(title: string, css: string, body: string, ops: boolean): string {
  const inner = ops ? `<div class="ops">${body}</div>` : body;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${ops ? OPS_CSS : ""}${css}</style></head><body class="np">${inner}</body></html>`;
}

async function main(): Promise<void> {
  const db = await seed();
  const tierFor = async (slug: string) => TIERS[slug] ?? null;

  const growth: SubscriptionRecord = { ...emptySubscription("vandenberg-roofing"), state: "active", tier: "growth", live: false };
  const view = await ownerChangeRequestView("vandenberg-roofing", growth, { now: NOW, store: db.changeRequests });
  const account = (
    <AccountView
      businessName="Vandenberg Roofing"
      email="owner@vandenberg.example"
      subscription={growth}
      previewLink={null}
      renewal={null}
      receiptRows={[]}
      statusView={{ state: "active", line: "Active on the Growth plan, in test mode.", canceledSiteLine: null, exportProfile: null, exportSite: null }}
      query={{}}
      cancelAction={noop}
      chooseTierAction={noop}
      updateCardAction={noop}
      changeRequests={<ChangeRequestsSection view={view} submitAction={noop} />}
    />
  );

  const rows = await listOpenChangeRequests({ now: NOW, store: db.changeRequests, tierFor });
  // Empty file roots: the overview's other groups read nothing, so the change request group stands alone.
  const dir = mkdtempSync(join(tmpdir(), "nl-shots-cr-"));
  const roots = { prospectsRoot: join(dir, "p"), sitesRoot: join(dir, "s"), subscriptionsRoot: join(dir, "sub"), interestRoot: join(dir, "i"), outboxRoot: join(dir, "o") };
  const dashboard = await collectDashboard(roots, {
    backend: "files",
    stockLibrary: () => Promise.resolve({ state: "files", providerLink: { label: "Pexels", url: "https://pexels.com" } }),
    uploads: () => Promise.resolve({ state: "not_wired" }),
    siteActionsFor: () => Promise.resolve([]),
    factCorrectionsFor: async () => [],
    now: () => NOW,
    openChangeRequests: async () => rows,
  });
  rmSync(dir, { recursive: true, force: true });

  const shots = [
    { name: "01-account-growth-change-requests", html: doc("Account", "", renderToStaticMarkup(account), false) },
    { name: "02-ops-change-request-queue", html: doc("Change requests", "", renderToStaticMarkup(<ChangeRequestsQueue rows={rows} csrf="csrf-demo" />), true) },
    { name: "03-ops-needs-attention", html: doc("Needs attention", DASHBOARD_CSS, renderToStaticMarkup(<NeedsAttention view={dashboard} />), true) },
  ];
  for (const s of shots) writeFileSync(join(OUT, `${s.name}.html`), s.html, "utf8");
  for (const r of rows) console.log(`${r.request.slug} ${r.tier} due ${r.dueAt} ${r.dueState}`);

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
