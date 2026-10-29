/**
 * Visual proof for the read-only operator dashboard (ADR-0022 slice 1). This
 * does not stand a server up behind the operator gate: it renders the same pure
 * presentational components the pages render (`dashboard-sections.tsx`,
 * `prospects/[slug]/sections.tsx`) against a seeded, populated fixture with the
 * real CSS (product surface tokens plus OPS_CSS), writes the HTML, and shoots it
 * with Playwright at 1280 and 390.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops.tsx
 *
 * The fixture is populated on purpose: in files mode the live stores are empty,
 * so a screenshot of the real page would show zeros. Stock stays "not modeled
 * here" because the stock library is database only; that is honest and shows the
 * not-yet-modeled labeling. Photo thumbnails point at the operator-gated media
 * route, which no static file can serve, so they are swapped for an inline
 * placeholder tile here.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { ActivityFeed, DASHBOARD_CSS, KpiTiles, NeedsAttention } from "@/app/control/ops/_components/dashboard-sections";
import type { DashboardView } from "@/app/_lib/ops/dashboard";
import { attentionView } from "@/app/_lib/media/stock-takedown-wiring";
import { stockTakedownAttention } from "@/app/_lib/media/stock-takedown";
import { CandidatesSection, ProspectSummary, SECTION_CSS, TenantExtrasSection } from "@/app/control/ops/prospects/[slug]/sections";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { TenantExtras } from "@/app/_lib/ops/tenant-detail";

const OUT = "out/screenshots/ops";
mkdirSync(OUT, { recursive: true });

const dashboard: DashboardView = {
  backend: "files",
  overview: {
    prospects: 7,
    generatedSites: 4,
    generationByState: { none: 2, generating: 0, ready: 4, failed: 1 },
    subscriptions: 3,
    subscriptionsByState: { none: 0, claimed: 1, active: 2, past_due: 0, canceled: 0 },
    subscriptionsMarkedTest: 2,
    interestSubmissions: 5,
    outboxMessages: 9,
  },
  activeSubscriptions: 2,
  revenue: { modeled: false, activeCount: 2, committedMonthlyTestUsd: 998 },
  outbound: { backend: "files", sentTest: 12, suppressed: 3 },
  stockPending: null,
  ownerPending: 2,
  needsAttention: {
    stockPending: { modeled: false, rows: [] },
    ownerPending: {
      modeled: true,
      rows: [
        {
          slug: "vandenberg-roofing",
          primary: "vandenberg-roofing",
          secondary: "hero, 1600x1200",
          at: "2026-09-26T09:12:00.000Z",
          href: "/ops/prospects/vandenberg-roofing",
          cli: 'npm run photo-link -- vandenberg-roofing --approve 8a1f... --operator "First Last"',
        },
        {
          slug: "lakeshore-electric",
          primary: "lakeshore-electric",
          secondary: "gallery, 1200x1600",
          at: "2026-09-26T08:40:00.000Z",
          href: "/ops/prospects/lakeshore-electric",
          cli: 'npm run photo-link -- lakeshore-electric --approve 3c9d... --operator "First Last"',
        },
      ],
    },
    qaFailed: {
      modeled: true,
      rows: [
        {
          slug: "ferndale-hvac",
          primary: "Ferndale HVAC",
          secondary: "QA gate failed: unsourced claim (certification not in business_facts)",
          at: "2026-09-25T22:03:00.000Z",
          href: "/ops/prospects/ferndale-hvac",
          cli: "see docs/11: clear a qa_failed generation (supersede), then regenerate",
        },
      ],
    },
    // The next two groups read the ops_audit ledger, which files mode does not
    // have, so the live page labels them not modeled there. They are populated
    // here, in the shape `collectDashboard` builds them under postgres, so the
    // screenshot shows their rows.
    lifecycle: {
      modeled: true,
      rows: [
        {
          slug: "lakeshore-electric",
          primary: "lakeshore-electric",
          secondary: "pause notice owed (failed:TypeError)",
          at: "2026-09-26T15:30:00.000Z",
          href: "/ops/subscriptions",
          cli: "repeat the same pause from /ops/subscriptions; it sends the owed notice",
        },
        {
          slug: "ferndale-hvac",
          primary: "ferndale-hvac",
          secondary: "cancel notice owed (held)",
          at: "2026-09-26T13:05:00.000Z",
          href: "/ops/subscriptions",
          cli: "repeat the same cancel from /ops/subscriptions; it sends the owed notice",
        },
      ],
    },
    rebuiltNotices: {
      modeled: true,
      rows: [
        {
          slug: "vandenberg-roofing",
          primary: "vandenberg-roofing",
          secondary: "site_rebuilt notice failed:TypeError, version live since 2026-09-26; still live: can be sent again",
          at: "2026-09-26T16:45:00.000Z",
          href: "/ops/generation/confirm?action=resend_notice&slug=vandenberg-roofing",
          hrefLabel: "re-send",
          cli: "plain confirm; no regenerate, no spend",
        },
        {
          slug: "lakeshore-electric",
          primary: "lakeshore-electric",
          secondary: "site_rebuilt notice failed:Error, version live since 2026-09-24; no longer live: tell the customer by hand",
          at: "2026-09-24T10:10:00.000Z",
          href: "/ops/prospects/lakeshore-electric",
          hrefLabel: "open",
          cli: "no console re-send: the notice would describe a site that is not live",
        },
      ],
    },
    // CF2: a live version whose owner-photo change no action_log row names,
    // in the shape `collectDashboard` builds it.
    ownerLedger: {
      modeled: true,
      rows: [
        {
          slug: "vandenberg-roofing",
          primary: "vandenberg-roofing",
          secondary:
            "The live version (4c1e2a9b-7d3f-4e8a-9b21-6f0d5c3e8a17) took 1 owner photo down; no action_log row names it (INV-1), so the owner has not been emailed.",
          at: "2026-09-27T09:20:00.000Z",
          href: "/ops/prospects/vandenberg-roofing",
          cli: 're-run the photos promote: npm run photo-link -- vandenberg-roofing --withdraw 8a1f... --operator "First Last"; it writes the missing rows, then the photo email',
        },
      ],
      problem: null,
    },
    // INV-29 P3 SR6: synthetic stock takedown rows, read through the real
    // reader and view from ops_audit-shaped rows, as `collectDashboard` does.
    stockTakedown: {
      modeled: true,
      rows: stockTakedownAttention([
        {
          action: "stock.withdraw",
          target: "5b0a7c1e-2d3f-4a5b-8c6d-7e8f9a0b1c2d",
          at: "2026-09-28T15:00:00.000Z",
          detail: {
            reason: "rights_request",
            tenants: 2,
            redress: { "vandenberg-roofing": "promoted", "lakeshore-electric": "refused:inputs_changed" },
            notices: { "vandenberg-roofing": "unsent:notice_unapproved" },
            positions: { "vandenberg-roofing": "tr-home-faq" },
          },
        },
      ]).map(attentionView),
    },
    unnotified: {
      modeled: true,
      rows: [
        {
          slug: "vandenberg-roofing",
          primary: "vandenberg-roofing",
          secondary: "site_photos.promote, unnotified since 2026-09-24T18:00:00.000Z",
          at: "2026-09-24T18:00:00.000Z",
          href: "/ops/prospects/vandenberg-roofing",
          cli: "INV-2 obligation: alert delivery is B3, a later task; surfaced here for now",
        },
      ],
    },
    total: 10,
  },
  activity: [
    { kind: "owner_action", at: "2026-09-26T11:20:00.000Z", slug: "vandenberg-roofing", summary: "site_photos.promote on vandenberg-roofing", detail: "owner notified 2026-09-26T11:20:05.000Z" },
    { kind: "generation", at: "2026-09-26T10:58:00.000Z", slug: "lakeshore-electric", summary: "Site generated for Lakeshore Electric", detail: "channel handoff" },
    { kind: "email", at: "2026-09-26T10:40:00.000Z", slug: null, summary: "magic_link email to owner@lakeshore-electric.example", detail: "transactional, credential-bearing links redacted" },
    { kind: "generation_failed", at: "2026-09-25T22:03:00.000Z", slug: "ferndale-hvac", summary: "Generation failed for Ferndale HVAC", detail: "QA gate failed: unsourced claim" },
    { kind: "email", at: "2026-09-25T14:11:00.000Z", slug: null, summary: "photos_up email to owner@vandenberg-roofing.example", detail: "transactional, credential-bearing links redacted" },
  ],
};

const prospect: ProspectRow = {
  slug: "vandenberg-roofing",
  businessName: "Vandenberg Roofing",
  city: "Ferndale",
  vertical: "roofing",
  generation: "ready",
  channel: "handoff",
  costUsd: 0.0412,
  ms: 8123,
  qaPassed: true,
  pageCount: 6,
  finishedAt: "2026-09-26T10:00:08.123Z",
  failure: null,
  previewLink: { status: "ready", url: "https://vandenberg-roofing.customerready.app/?k=token" },
  subscriptionState: "active",
  phoneOnFile: true,
  record: "record",
  error: null,
};

const extras: TenantExtras = {
  backend: "files",
  subscription: {
    state: "active",
    tier: "growth",
    tierName: "Growth",
    priceUsd: 499,
    ownerEmail: "owner@vandenberg-roofing.example",
    claimedAt: "2026-09-20T12:00:00.000Z",
    startedAt: "2026-09-20T12:05:00.000Z",
    currentPeriodEnd: "2026-10-20T12:05:00.000Z",
    canceledAt: null,
    publishedAt: "2026-09-20T12:05:00.000Z",
    test: true,
  },
  ownerPhotos: [
    { mediaId: "8a1f2c3d-1111-4111-8111-111111111111", slot: "hero", altText: "a finished roof", width: 1600, height: 1200, reviewStatus: "approved", reviewedBy: "First Last", reviewedAt: "2026-09-24T10:00:00.000Z", createdAt: "2026-09-24T09:00:00.000Z" },
    { mediaId: "8a1f2c3d-2222-4222-8222-222222222222", slot: "gallery", altText: "a crew on site", width: 1200, height: 1600, reviewStatus: "pending", reviewedBy: null, reviewedAt: null, createdAt: "2026-09-26T09:12:00.000Z" },
  ],
  stockPhotos: null,
  actions: [
    {
      id: "act_1",
      tenantId: "t1",
      slug: "vandenberg-roofing",
      consentGrantId: "grant_9f3a",
      class: "site_photos",
      action: "site_photos.promote",
      target: null,
      payload: {},
      performedAt: "2026-09-26T11:20:00.000Z",
      notifiedAt: "2026-09-26T11:20:05.000Z",
    },
    {
      id: "act_2",
      tenantId: "t1",
      slug: "vandenberg-roofing",
      consentGrantId: "grant_9f3a",
      class: "site_photos",
      action: "site_photos.promote",
      target: null,
      payload: {},
      performedAt: "2026-09-24T18:00:00.000Z",
      notifiedAt: null,
    },
  ],
};

/** A grey placeholder tile in place of the gated media route no static file can serve. */
const PLACEHOLDER =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" width="180" height="120"><rect width="180" height="120" fill="rgb(225,222,214)"/><text x="90" y="64" font-family="sans-serif" font-size="11" fill="rgb(85,98,91)" text-anchor="middle">gated media</text></svg>',
  );

function doc(title: string, css: string, bodyHtml: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${css}</style></head><body class="np"><div class="ops">${bodyHtml}</div></body></html>`;
}

const overviewBody = renderToStaticMarkup(
  <main>
    <div className="ops-head">
      <h1>Back house</h1>
      <span className="ops-note" style={{ margin: 0 }}>
        Read only. Phase 1 file stores.
      </span>
    </div>
    <KpiTiles view={dashboard} />
    <NeedsAttention view={dashboard} />
    <ActivityFeed view={dashboard} />
  </main>,
);

const detailBody = renderToStaticMarkup(
  <main>
    <p className="ops-note" style={{ marginBottom: 8 }}>
      <a href="/ops/prospects">All prospects</a>
    </p>
    <div className="ops-head">
      <h1 className="ops-mono ops-slug">vandenberg-roofing</h1>
      <span className="ops-note" style={{ margin: 0 }}>
        Read only.
      </span>
    </div>
    <p className="ops-note">
      <a href="/ops/prospects/vandenberg-roofing/site">View the stored site</a>
    </p>
    <ProspectSummary row={prospect} />
    <TenantExtrasSection slug="vandenberg-roofing" extras={extras} />
    <CandidatesSection view={{ status: "absent" }} />
  </main>,
).replaceAll(/src="\/ops\/prospects\/[^"]*?\/site-media\/[^"]*?"/g, `src="${PLACEHOLDER}"`);

writeFileSync(join(OUT, "overview.html"), doc("Overview", DASHBOARD_CSS, overviewBody), "utf8");
writeFileSync(join(OUT, "detail.html"), doc("Tenant detail", SECTION_CSS, detailBody), "utf8");

async function launch() {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    if (existsSync(explicit)) return await chromium.launch({ executablePath: explicit });
  } catch {
    // fall through to the bundled browser
  }
  return await chromium.launch();
}

async function main(): Promise<void> {
  const browser = await launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await context.newPage();

  for (const name of ["overview", "detail"]) {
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
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
