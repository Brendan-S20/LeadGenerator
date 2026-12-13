/**
 * Visual proof for the /ops/gbp layout fix: the Business Profile manager
 * invitations table with mocked rows, the empty state, and the off line.
 * Renders the same pure component the page renders, inside the ops layout's
 * `.ops` wrapper and CSS, then shoots it with Playwright at 390 and 1280.
 *
 * Exits non-zero if, at any width, the page scrolls sideways, a column cannot
 * be reached by scrolling the table region, the region scrolls but cannot be
 * scrolled by keyboard, a location id or tenant slug wraps, a location id sits
 * closer than 16px to the Problem badge beside it, or the empty state renders
 * as a table.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-gbp.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { GbpManagerOps } from "@/app/control/ops/gbp/view";
import type { OpsManagerRow, OpsManagerView, OpsWriteRow } from "@/app/_lib/gbp/views";

const OUT = "out/screenshots/ops-gbp";
const SHOTS = process.env.SHOTS_DIR ?? ".helm/screenshots/ops-gbp";
const WIDTHS = [390, 1280];
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const at = (s: string) => new Date(s);
function row(over: Partial<OpsManagerRow>): OpsManagerRow {
  return {
    tenantSlug: "woodward-plumbing",
    state: "accepted",
    invitedAt: at("2026-11-02T15:00:00Z"),
    googleInvitation: "accounts/1/invitations/i",
    locationId: "9876543210123456789",
    acceptedAt: at("2026-11-03T15:00:00Z"),
    declineReason: null,
    removeRequestedAt: null,
    removalDueBy: null,
    removalOverdue: false,
    failure: null,
    failureAt: null,
    failureKind: null,
    ...over,
  };
}

const ROWS: OpsManagerRow[] = [
  row({
    removeRequestedAt: at("2026-11-04T15:00:00Z"),
    removalDueBy: at("2026-11-13T00:00:00Z"),
    removalOverdue: true,
    failure: "remove_failed",
    failureAt: at("2026-11-09T15:00:00Z"),
    failureKind: "unavailable",
  }),
  row({ tenantSlug: "grand-river-roofing-and-gutter", locationId: "1122334455667788990", failure: "location_unresolved", failureAt: at("2026-11-08T12:00:00Z"), failureKind: "not_found" }),
  row({ tenantSlug: "delta-electric", locationId: "5550001112223334445", removeRequestedAt: at("2026-11-09T15:00:00Z"), removalDueBy: at("2026-11-18T00:00:00Z") }),
  row({ tenantSlug: "echo-landscaping", state: "declined", acceptedAt: null, locationId: null, declineReason: "not_owner" as OpsManagerRow["declineReason"] }),
  row({ tenantSlug: "foxtrot-hvac", state: "invited", acceptedAt: null, locationId: null }),
];

const WRITES: OpsWriteRow[] = [
  { tenantSlug: "grand-river-roofing-and-gutter", performedAt: at("2026-11-09T18:30:00Z"), what: "Phone number, Hours, Website", notifiedAt: null, noticeLate: false },
  { tenantSlug: "delta-electric", performedAt: at("2026-11-07T14:05:00Z"), what: "Google post", notifiedAt: null, noticeLate: true },
  { tenantSlug: "woodward-plumbing", performedAt: at("2026-11-05T16:00:00Z"), what: "Hours", notifiedAt: at("2026-11-05T17:00:00Z"), noticeLate: false },
];

const counts = { invited: 1, pending: 0, accepted: 3, declined: 1, removed: 0 };
const VIEWS: { name: string; view: OpsManagerView }[] = [
  { name: "ops-rows", view: { kind: "rows", rows: ROWS, writes: WRITES, counts, failing: 2, overdue: 1 } },
  { name: "ops-empty", view: { kind: "rows", rows: [], writes: [], counts: { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 }, failing: 0, overdue: 0 } },
  { name: "ops-off", view: { kind: "off" } },
];

async function main(): Promise<void> {
  const css = `${PRODUCT_SURFACE_CSS}${OPS_CSS}`;
  for (const s of VIEWS) {
    const body = renderToStaticMarkup(
      <div className="ops">
        <GbpManagerOps view={s.view} />
      </div>,
    );
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ops GBP ${s.name}</title><style>${css}</style></head><body class="np">${body}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  for (const s of VIEWS) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      if (await page.$(".ops-scroll")) {
        // The same width with the table region scrolled fully right: proof the last columns are reachable.
        await page.$eval(".ops-scroll", (el) => {
          el.scrollLeft = el.scrollWidth;
        });
        await page.screenshot({ path: join(SHOTS, `${s.name}-${width}-scrolled.png`), fullPage: true });
        await page.$eval(".ops-scroll", (el) => {
          el.scrollLeft = 0;
        });
      }
      const m = await page.evaluate(() => {
        const doc = document.documentElement.scrollWidth;
        const region = document.querySelector<HTMLElement>(".ops-scroll");
        const emptyTable = !!document.querySelector("td[colspan]");
        if (!region) return { doc, columns: "n/a", gap: "n/a", wrapped: 0, keyboard: true, emptyTable };
        const keyboard = region.scrollWidth <= region.clientWidth || (region.tabIndex === 0 && getComputedStyle(region).overflowX !== "visible");
        // Scroll the region fully right, then every header must sit inside it.
        region.scrollLeft = region.scrollWidth;
        const box = region.getBoundingClientRect();
        const hidden = [...region.querySelectorAll("th")]
          .filter((th) => {
            const r = th.getBoundingClientRect();
            return r.right > box.right + 1 && r.left > box.left;
          })
          .map((th) => th.textContent);
        region.scrollLeft = 0;
        // Narrowest horizontal gap between a location id and the Problem cell's badge in the same row.
        let gap: number | string = "n/a";
        for (const tr of region.querySelectorAll("tbody tr")) {
          const loc = tr.querySelector("td:nth-child(5)");
          const flag = tr.querySelector("td:nth-child(6) .gbp-flag");
          if (!loc?.textContent || !flag) continue;
          const text = document.createRange();
          text.selectNodeContents(loc);
          const g = flag.getBoundingClientRect().left - Math.max(...[...text.getClientRects()].map((r) => r.right));
          gap = typeof gap === "number" ? Math.min(gap, g) : g;
        }
        // Ids and slugs must read on one line: a range over a wrapped cell has more than one line box.
        let wrapped = 0;
        for (const td of region.querySelectorAll("tbody td:nth-child(1), tbody td:nth-child(5)")) {
          if (!td.textContent) continue;
          const range = document.createRange();
          range.selectNodeContents(td);
          const tops = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
          if (tops.size > 1) wrapped++;
        }
        return { doc, columns: hidden.length ? `unreachable: ${hidden.join(", ")}` : "all reachable", gap, wrapped, keyboard, emptyTable };
      });
      console.log(
        `${s.name} ${width}: page scrollWidth=${m.doc}, columns ${m.columns}, keyboard-scrollable=${m.keyboard}, wrapped id cells=${m.wrapped}, id-to-badge gap=${m.gap}, colspan empty row=${m.emptyTable}`,
      );
      if (m.doc > width || m.columns.startsWith("unreachable") || !m.keyboard || m.wrapped > 0 || m.emptyTable || (typeof m.gap === "number" && m.gap < 16)) process.exitCode = 1;
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
