/**
 * Visual proof for issue #97: the publish status, live domain and plan columns
 * on /ops/prospects, the status filter, the live, offline and domain tiles on
 * /ops, and the nav with Domains, Change requests and Intake.
 *
 * No server and no database. `loadSiteStatuses` runs over an in-memory publish
 * store, subscription reader and domain list seeded below; the page components
 * (`KpiTiles`, `StatusFilter`, `ProspectsTable`) and the nav list (`OPS_NAV`)
 * are the ones the pages render, with the real CSS. The tenants are invented.
 * Shoots 390, 820, 1024 and 1440 and exits nonzero if a page scrolls sideways.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-status.tsx
 *
 * Writes out/screenshots/ops-status/<name>.html and .helm/screenshots/issue-97/<name>-<width>.webp.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import sharp from "sharp";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { OPS_NAV } from "@/app/control/ops/_components/ops-nav";
import { DASHBOARD_CSS, KpiTiles } from "@/app/control/ops/_components/dashboard-sections";
import { bucketCounts, PROSPECTS_CSS, ProspectsTable, StatusFilter, type ProspectListRow } from "@/app/control/ops/prospects/prospects-table";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { loadSiteStatuses, type PublishBucket } from "@/app/_lib/ops/site-status";
import type { DashboardView } from "@/app/_lib/ops/dashboard";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { PublishState, PublishStore } from "@/app/_lib/publish/store";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { PublishEventRow, TenantDomainRow } from "@/lib/providers/db/types";

const OUT = "out/screenshots/ops-status";
const SHOTS = ".helm/screenshots/issue-97";
const WIDTHS = [390, 820, 1024, 1440] as const;
const AT = "2026-10-21T15:00:00.000Z";
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

type Seed = { slug: string; name: string; city: string; state: PublishState; sub: Pick<SubscriptionRecord, "state" | "live">; unpublish?: string; publish?: string };

const SEEDS: Seed[] = [
  { slug: "brackwell-plumbing", name: "Brackwell Plumbing", city: "Holland", state: { status: "live", publishedAt: AT }, sub: { state: "none", live: null }, publish: "outreach" },
  { slug: "dunmore-roofing", name: "Dunmore Roofing", city: "Zeeland", state: { status: "live", publishedAt: AT }, sub: { state: "active", live: false } },
  { slug: "elsing-electric", name: "Elsing Electric", city: "Grand Haven", state: { status: "paused", publishedAt: AT }, sub: { state: "active", live: false } },
  { slug: "fennick-hvac", name: "Fennick Heating and Cooling", city: "Wyoming", state: { status: "offboarding", publishedAt: AT }, sub: { state: "canceled", live: false }, unpublish: "canceled" },
  { slug: "galloway-lawn", name: "Galloway Lawn Care", city: "Hudsonville", state: { status: "preview", publishedAt: null }, sub: { state: "claimed", live: null } },
  { slug: "harrowgate-pest", name: "Harrowgate Pest Control", city: "Jenison", state: { status: "paused", publishedAt: AT }, sub: { state: "none", live: null }, unpublish: "owner_takedown_request" },
  { slug: "ivelle-painting", name: "Ivelle Painting", city: "Allendale", state: { status: "publishing", publishedAt: null }, sub: { state: "active", live: false } },
];

const DOMAINS: TenantDomainRow[] = [
  { slug: "dunmore-roofing", domain: "dunmoreroofing.com", status: "verified", records: [], lastCheckedAt: AT, verifiedAt: AT, createdAt: AT, ssl: null },
  { slug: "elsing-electric", domain: "elsingelectric.com", status: "pending", records: [], lastCheckedAt: AT, verifiedAt: null, createdAt: AT, ssl: null },
];

function store(): PublishStore {
  const no = async () => {
    throw new Error("read only");
  };
  return {
    state: async (slug) => SEEDS.find((s) => s.slug === slug)?.state ?? { status: "preview", publishedAt: null },
    setState: no,
    recordReview: no,
    latestReview: async () => null,
    logEvent: no,
    latestEvent: async (slug, action): Promise<PublishEventRow | null> => {
      const seed = SEEDS.find((s) => s.slug === slug);
      const result = action === "publish" ? seed?.publish : seed?.unpublish;
      return result && action ? { slug, action, result, actor: "ops", siteRef: null, rules: [], at: AT } : null;
    },
  };
}

function prospect(seed: Seed): ProspectRow {
  return {
    slug: seed.slug,
    businessName: seed.name,
    city: seed.city,
    vertical: null,
    generation: "ready",
    channel: "handoff",
    costUsd: null,
    ms: null,
    qaPassed: true,
    pageCount: 5,
    finishedAt: AT,
    failure: null,
    previewLink: { status: "ready", url: `https://${seed.slug}.customerready.app/?k=example` },
    subscriptionState: seed.sub.state,
    record: "record",
    phoneOnFile: true,
    error: null,
  };
}

function shell(body: React.ReactNode): string {
  return renderToStaticMarkup(
    <div className="ops">
      <div className="ops-bar">
        <nav aria-label="Back house">
          <ul className="ops-nav">
            {OPS_NAV.map((item) => (
              <li key={item.href}>
                <a href={item.href}>{item.label}</a>
              </li>
            ))}
          </ul>
        </nav>
        <form className="ops-signout">
          <button type="button">Sign out</button>
        </form>
      </div>
      {body}
    </div>,
  );
}

function doc(title: string, css: string, bodyHtml: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${css}</style></head><body class="np">${bodyHtml}</body></html>`;
}

async function main(): Promise<void> {
  const read = await loadSiteStatuses(
    SEEDS.map((s) => s.slug),
    undefined,
    { publish: store(), subscription: async (slug) => SEEDS.find((s) => s.slug === slug)!.sub, domains: async () => DOMAINS },
  );
  const all: ProspectListRow[] = SEEDS.map((s) => ({ ...prospect(s), site: read.bySlug.get(s.slug) ?? null }));

  const dashboard = {
    backend: "postgres",
    overview: {
      prospects: SEEDS.length,
      generatedSites: SEEDS.length,
      generationByState: { none: 0, generating: 0, ready: SEEDS.length, failed: 0 },
      subscriptions: 5,
      subscriptionsByState: { none: 2, claimed: 1, active: 3, past_due: 0, canceled: 1 },
      subscriptionsMarkedTest: 4,
      interestSubmissions: 0,
      outboxMessages: 0,
    },
    activeSubscriptions: 3,
    revenue: { modeled: false, activeCount: 3, committedMonthlyTestUsd: 447 },
    outbound: { backend: "postgres", sentTest: 0, suppressed: 0 },
    stockPending: 0,
    ownerPending: 0,
    siteStatus: read.summary,
  } as unknown as DashboardView;

  const prospectsPage = (filter: PublishBucket | null) => {
    const rows = filter ? all.filter((r) => r.site?.publish.bucket === filter) : all;
    return shell(
      <main>
        <div className="ops-head">
          <h1>Prospects</h1>
          <span className="ops-note" style={{ margin: 0 }}>
            {filter ? `${rows.length} of ${all.length}` : all.length} records
          </span>
        </div>
        <StatusFilter current={filter} counts={bucketCounts(all)} />
        <TableRegion id="prospects" note="Seeded, invented tenants for the screenshot.">
          <ProspectsTable rows={rows} />
        </TableRegion>
      </main>,
    );
  };

  const pages = [
    {
      name: "overview",
      html: doc(
        "Overview",
        DASHBOARD_CSS,
        shell(
          <main>
            <div className="ops-head">
              <h1>Back house</h1>
            </div>
            <KpiTiles view={dashboard} />
          </main>,
        ),
      ),
    },
    { name: "prospects", html: doc("Prospects", PROSPECTS_CSS, prospectsPage(null)) },
    { name: "prospects-offline", html: doc("Prospects offline", PROSPECTS_CSS, prospectsPage("offline")) },
  ];
  for (const p of pages) writeFileSync(join(OUT, `${p.name}.html`), p.html, "utf8");

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {}).catch(() => chromium.launch());
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  let overflow = false;
  for (const p of pages) {
    await page.goto(`file://${join(process.cwd(), OUT, `${p.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > width) overflow = true;
      const png = await page.screenshot({ fullPage: true });
      await sharp(png).webp({ quality: 80 }).toFile(join(SHOTS, `${p.name}-${width}.webp`));
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth}`);
    }
  }
  await browser.close();
  if (overflow) {
    console.error("a page scrolls sideways");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
