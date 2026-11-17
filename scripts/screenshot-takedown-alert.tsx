/**
 * Visual proof for the take-down deadline surfaces (issue #41, follow-up to
 * PR #185): /ops/takedowns with its due and overdue marks, and the ops
 * overview's "Take-down requests past 1 business day" group. Like
 * scripts/screenshot-ops.tsx it stands no server up: it renders the REAL
 * `OpsTakedownsView` and `NeedsAttention` with the page's CSS over seeded
 * rows (fictional slugs and .example addresses, no customer data), and the
 * real `takedownsOverdueGroup` builds the group from those rows.
 *
 * Shoots 390 and 1280 and exits nonzero if a page scrolls sideways.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-takedown-alert.tsx
 *
 * Writes .helm/screenshots/issue-41-takedown-alert/<name>-<width>.png.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { DASHBOARD_CSS, NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import { OpsTakedownsView } from "@/app/control/ops/takedowns/view";
import { takedownsOverdueGroup } from "@/app/_lib/ops/takedowns";
import type { AttentionGroup, DashboardView } from "@/app/_lib/ops/dashboard";
import type { TakedownRequestRow } from "@/lib/providers/db";

const OUT = ".helm/screenshots/issue-41-takedown-alert";
const HTML = join(OUT, "html");
mkdirSync(HTML, { recursive: true });
const WIDTHS = [390, 1280] as const;
// A Wednesday at noon UTC. The overdue request came in the Friday before.
const NOW = new Date("2026-11-18T12:00:00.000Z");

const row = (id: string, slug: string, name: string, relationship: TakedownRequestRow["relationship"], receivedAt: string, resolvedAt: string | null = null): TakedownRequestRow => ({
  id,
  scope: "site",
  target: null,
  mediaId: null,
  slug,
  requesterName: name,
  requesterEmail: `${name.split(" ")[0]?.toLowerCase()}@${slug.split("-")[0]}.example`,
  relationship,
  message: relationship === "owner" ? "Please take this down." : null,
  receivedAt,
  resolvedAt,
  resolvedBy: resolvedAt ? "operator:op_dana" : null,
  resolution: resolvedAt ? "taken_offline" : null,
});

const ROWS: TakedownRequestRow[] = [
  row("a", "vandenberg-roofing", "Pat Vandenberg", "owner", "2026-11-13T15:00:00.000Z"),
  row("b", "lakeshore-electric", "Sam Lake", "staff", "2026-11-18T09:00:00.000Z"),
  row("c", "harbor-plumbing", "Jo Harbor", "owner", "2026-11-10T20:00:00.000Z", "2026-11-11T14:00:00.000Z"),
];

function opsDoc(title: string, body: string, css = ""): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${css}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

async function main(): Promise<void> {
  const pages: string[] = [];
  const save = (name: string, html: string) => {
    writeFileSync(join(HTML, `${name}.html`), html, "utf8");
    pages.push(name);
  };

  save("01-takedowns-queue", opsDoc("Take-down requests", renderToStaticMarkup(<OpsTakedownsView rows={{ rows: ROWS, unread: false }} now={NOW} />)));

  const empty: AttentionGroup = { modeled: true, rows: [] };
  const takedownsOverdue = await takedownsOverdueGroup(NOW, async () => ROWS);
  const needsAttention: DashboardView["needsAttention"] = {
    stockPending: { modeled: false, rows: [] },
    ownerPending: empty,
    qaFailed: empty,
    lifecycle: { modeled: false, rows: [] },
    rebuiltNotices: { modeled: false, rows: [] },
    ownerLedger: empty,
    stockTakedown: { modeled: false, rows: [] },
    noPhone: empty,
    changeRequestsDue: empty,
    takedownsOverdue,
    unnotified: empty,
    total: takedownsOverdue.rows.length,
  };
  const view = { needsAttention } as unknown as DashboardView;
  save(
    "02-overview-attention",
    opsDoc(
      "Back house",
      renderToStaticMarkup(
        <main>
          <div className="ops-head">
            <h1>Back house</h1>
            <span className="ops-note" style={{ margin: 0 }}>
              Read only.
            </span>
          </div>
          <NeedsAttention view={view} />
        </main>,
      ),
      DASHBOARD_CSS,
    ),
  );

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }).catch(() => chromium.launch()) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  let overflow = false;
  for (const name of pages) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`file://${join(process.cwd(), HTML, `${name}.html`)}`, { waitUntil: "load" });
      await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
      const w = await page.evaluate(() => document.documentElement.scrollWidth);
      if (w > width) overflow = true;
      console.log(`${name} ${width}: scrollWidth ${w}${w > width ? " OVERFLOW" : ""}`);
    }
  }
  await browser.close();
  if (overflow) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
