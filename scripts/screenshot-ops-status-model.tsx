/**
 * Visual proof for issue #168: the service health panel, the outreach and
 * customer site tiles and the collapsed needs-attention queue on /ops; the
 * stage, site and billing columns on /ops/prospects; the status block on one
 * prospect; the billing column on /ops/subscriptions; and the access line on
 * each.
 *
 * No server and no database. `loadSiteStatuses` runs over an in-memory
 * publish store, subscription reader and domain list seeded below; the page
 * components are the ones the pages render, with the real CSS. The tenants
 * are invented. The health panel is fed production's shape today: postgres,
 * no OPS_ALERT_TO, no SMTP. Shoots 390 and 1280 and exits nonzero if a page
 * scrolls sideways.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-status-model.tsx
 *
 * Writes out/screenshots/ops-status-model/<name>.html and .helm/screenshots/issue-168/<name>-<width>.webp.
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
import { DASHBOARD_CSS, KpiTiles, NeedsAttention, ServiceHealth } from "@/app/control/ops/_components/dashboard-sections";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { STATUS_SUMMARY_CSS, StatusSummary } from "@/app/control/ops/_components/status-summary";
import { bucketCounts, PROSPECTS_CSS, ProspectsTable, StatusFilter, type ProspectListRow } from "@/app/control/ops/prospects/prospects-table";
import { ProspectSummary, SECTION_CSS } from "@/app/control/ops/prospects/[slug]/sections";
import { LIFECYCLE_CSS, SubscriptionRowView } from "@/app/control/ops/subscriptions/sections";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { loadSiteStatuses } from "@/app/_lib/ops/site-status";
import { prospectStageOf, prospectStatusOf } from "@/app/_lib/ops/prospect-status";
import { serviceHealth } from "@/app/_lib/ops/service-health";
import type { AttentionGroup, DashboardView, NeedsAttentionView } from "@/app/_lib/ops/dashboard";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { SubscriptionRow } from "@/app/_lib/ops/subscriptions";
import type { PublishState, PublishStore } from "@/app/_lib/publish/store";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { FactsGateKind } from "@/app/_lib/status/model";
import type { PublishEventRow, TenantDomainRow } from "@/lib/providers/db/types";

const OUT = "out/screenshots/ops-status-model";
const SHOTS = ".helm/screenshots/issue-168";
const WIDTHS = [390, 1280] as const;
const AT = "2026-11-03T15:00:00.000Z";
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

type Seed = {
  slug: string;
  name: string;
  city: string;
  state: PublishState;
  sub: Pick<SubscriptionRecord, "state" | "live">;
  facts: FactsGateKind | null;
  unpublish?: string;
  publish?: string;
  generation?: ProspectRow["generation"];
};

const SEEDS: Seed[] = [
  { slug: "brackwell-plumbing", name: "Brackwell Plumbing", city: "Holland", state: { status: "live", publishedAt: AT }, sub: { state: "none", live: null }, publish: "outreach", facts: null },
  { slug: "dunmore-roofing", name: "Dunmore Roofing", city: "Zeeland", state: { status: "live", publishedAt: AT }, sub: { state: "active", live: false }, publish: "live", facts: "confirmed" },
  { slug: "elsing-electric", name: "Elsing Electric", city: "Grand Haven", state: { status: "paused", publishedAt: AT }, sub: { state: "active", live: false }, facts: "confirmed" },
  { slug: "fennick-hvac", name: "Fennick Heating and Cooling", city: "Wyoming", state: { status: "offboarding", publishedAt: AT }, sub: { state: "canceled", live: false }, unpublish: "canceled", facts: "confirmed" },
  { slug: "galloway-lawn", name: "Galloway Lawn Care", city: "Hudsonville", state: { status: "preview", publishedAt: null }, sub: { state: "claimed", live: null }, facts: "needs_confirmation" },
  { slug: "harrowgate-pest", name: "Harrowgate Pest Control", city: "Jenison", state: { status: "paused", publishedAt: AT }, sub: { state: "none", live: null }, unpublish: "owner_takedown_request", facts: null },
  { slug: "ivelle-painting", name: "Ivelle Painting", city: "Allendale", state: { status: "preview", publishedAt: null }, sub: { state: "none", live: null }, facts: null, generation: "generating" },
];

const DOMAINS: TenantDomainRow[] = [
  { slug: "dunmore-roofing", domain: "dunmoreroofing.com", status: "verified", records: [], lastCheckedAt: AT, verifiedAt: AT, createdAt: AT, ssl: null },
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
    generation: seed.generation ?? "ready",
    channel: "handoff",
    costUsd: null,
    ms: null,
    qaPassed: seed.generation ? null : true,
    pageCount: seed.generation ? null : 5,
    finishedAt: seed.generation ? null : AT,
    failure: null,
    previewLink: { status: "ready", url: `https://${seed.slug}.customerready.app/?k=example` },
    subscriptionState: seed.sub.state,
    record: "record",
    phoneOnFile: true,
    error: null,
  };
}

const WRITE = { operator: { displayName: "Brendan" } };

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

const empty = (): AttentionGroup => ({ modeled: true, rows: [] });
const unmodeled = (): AttentionGroup => ({ modeled: false, rows: [] });

async function main(): Promise<void> {
  const read = await loadSiteStatuses(
    SEEDS.map((s) => s.slug),
    undefined,
    { publish: store(), subscription: async (slug) => SEEDS.find((s) => s.slug === slug)!.sub, domains: async () => DOMAINS },
  );
  const all: ProspectListRow[] = SEEDS.map((s) => {
    const row = prospect(s);
    const site = read.bySlug.get(s.slug) ?? null;
    return { ...row, site, stage: prospectStageOf(row, site, s.facts) };
  });

  const needsAttention: NeedsAttentionView = {
    stockPending: unmodeled(),
    ownerPending: empty(),
    qaFailed: empty(),
    lifecycle: empty(),
    rebuiltNotices: empty(),
    ownerLedger: empty(),
    stockTakedown: empty(),
    noPhone: empty(),
    changeRequestsDue: {
      modeled: true,
      rows: [
        {
          slug: "dunmore-roofing",
          primary: "dunmore-roofing",
          secondary: "Late: swap the hero photo for the new truck (Foundation, due 2026-11-02)",
          at: "2026-11-02T17:00:00.000Z",
          href: "/ops/change-requests",
          cli: "make the change, then Mark done in /ops/change-requests",
        },
      ],
    },
    unnotified: { modeled: true, rows: [], problem: "The alert email cannot reach you: OPS_ALERT_TO is not set; no transactional sender is configured. Late rows reach you only here." },
    total: 1,
  };

  const dashboard = {
    backend: "postgres",
    overview: {
      prospects: SEEDS.length,
      generatedSites: SEEDS.length - 1,
      generationByState: { none: 0, generating: 1, ready: SEEDS.length - 1, failed: 0 },
      subscriptions: 4,
      subscriptionsByState: { none: 3, claimed: 1, active: 2, past_due: 0, canceled: 1 },
      subscriptionsMarkedTest: 3,
      interestSubmissions: 0,
      outboxMessages: 0,
    },
    activeSubscriptions: 2,
    revenue: { modeled: false, activeCount: 2, committedMonthlyTestUsd: 298 },
    outbound: { backend: "postgres", sentTest: 0, suppressed: 0 },
    stockPending: 0,
    ownerPending: 0,
    needsAttention,
    activity: [],
    siteStatus: read.summary,
  } as unknown as DashboardView;

  // Production's shape today: postgres, OPS_ALERT_TO unset, no SMTP.
  const health = serviceHealth({
    backend: "postgres",
    alertRecipient: false,
    cronSecret: true,
    sender: "none",
    startFormServes: true,
    startFormLive: true,
    leadFormEnabled: false,
    leadCaptureLive: false,
    directoryLive: false,
  });

  const overview = shell(
    <main>
      <div className="ops-head">
        <h1>Back house</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          Live database.
        </span>
        <AccessNote write={WRITE} pageHasActions={false} />
      </div>
      <ServiceHealth view={health} />
      <KpiTiles view={dashboard} />
      <NeedsAttention view={dashboard} />
    </main>,
  );

  const prospects = shell(
    <main>
      <div className="ops-head">
        <h1>Prospects</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {all.length} records
        </span>
        <AccessNote write={WRITE} pageHasActions={false} />
      </div>
      <StatusFilter current={null} counts={bucketCounts(all)} />
      <TableRegion id="prospects" note="Seeded, invented tenants for the screenshot. Site says what a visitor to the public address gets; Billing is the subscription record's own words.">
        <ProspectsTable rows={all} />
      </TableRegion>
    </main>,
  );

  const outreach = SEEDS[0]!;
  const outreachRow = prospect(outreach);
  const outreachStatus = prospectStatusOf(outreachRow, read.bySlug.get(outreach.slug) ?? null, outreach.facts, "none");
  const prospectDetail = shell(
    <main>
      <p className="ops-note" style={{ marginBottom: 8 }}>
        <a href="/ops/prospects">All prospects</a>
      </p>
      <div className="ops-head">
        <h1 className="ops-mono ops-slug">{outreach.slug}</h1>
        <AccessNote write={WRITE} pageHasActions={true} />
      </div>
      <StatusSummary model={outreachStatus} />
      <p className="ops-note">
        <a href="#">View the stored site</a>
      </p>
      <ProspectSummary row={outreachRow} />
    </main>,
  );

  const subs: SubscriptionRow[] = [
    { slug: "dunmore-roofing", state: "active", tier: "foundation", tierName: "Foundation", priceUsd: 149, ownerEmail: "x", claimedAt: AT, startedAt: AT, currentPeriodEnd: "2026-12-03T15:00:00.000Z", canceledAt: null, publishedAt: AT, test: true, receipts: [] },
    { slug: "elsing-electric", state: "active", tier: "foundation", tierName: "Foundation", priceUsd: 149, ownerEmail: "x", claimedAt: AT, startedAt: AT, currentPeriodEnd: "2026-12-03T15:00:00.000Z", canceledAt: null, publishedAt: AT, test: true, receipts: [] },
    { slug: "fennick-hvac", state: "canceled", tier: "foundation", tierName: "Foundation", priceUsd: 149, ownerEmail: "x", claimedAt: AT, startedAt: AT, currentPeriodEnd: null, canceledAt: AT, publishedAt: AT, test: true, receipts: [] },
    { slug: "galloway-lawn", state: "claimed", tier: null, tierName: null, priceUsd: null, ownerEmail: "x", claimedAt: AT, startedAt: null, currentPeriodEnd: null, canceledAt: null, publishedAt: null, test: false, receipts: [] },
  ] as unknown as SubscriptionRow[];
  const subscriptions = shell(
    <main>
      <div className="ops-head">
        <h1>Subscriptions</h1>
        <span className="ops-note" style={{ margin: 0 }}>
          {subs.length} records
        </span>
        <AccessNote write={WRITE} pageHasActions={true} />
      </div>
      <TableRegion id="subscriptions" note="Seeded, invented records for the screenshot. Billing is the record's own state in the status model's words; Test is read from the record itself.">
        <table className="ops-table">
          <thead>
            <tr>
              <th scope="col">Slug</th>
              <th scope="col">Controls</th>
              <th scope="col">Billing</th>
              <th scope="col">Tier</th>
              <th scope="col" className="ops-num">
                Price
              </th>
              <th scope="col">Owner</th>
              <th scope="col">Claimed</th>
              <th scope="col">Started</th>
              <th scope="col">Period end</th>
              <th scope="col">Canceled</th>
              <th scope="col">First published</th>
              <th scope="col">Receipts</th>
            </tr>
          </thead>
          <tbody>
            {subs.map((row) => (
              <SubscriptionRowView key={row.slug} row={row} write={true} />
            ))}
          </tbody>
        </table>
      </TableRegion>
    </main>,
  );

  const pages = [
    { name: "overview", html: doc("Overview", DASHBOARD_CSS, overview) },
    { name: "prospects", html: doc("Prospects", PROSPECTS_CSS, prospects) },
    { name: "prospect", html: doc("Prospect", SECTION_CSS + STATUS_SUMMARY_CSS, prospectDetail) },
    { name: "subscriptions", html: doc("Subscriptions", LIFECYCLE_CSS, subscriptions) },
  ];
  for (const p of pages) writeFileSync(join(OUT, `${p.name}.html`), p.html, "utf8");

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {}).catch(() => chromium.launch());
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  let overflow = false;
  let banned = false;
  for (const p of pages) {
    await page.goto(`file://${join(process.cwd(), OUT, `${p.name}.html`)}`, { waitUntil: "load" });
    // The retired label must be on no page, and the access line never says read only where actions write.
    const text = await page.evaluate(() => document.body.innerText);
    if (/Published \/ live/i.test(text) || /Read only\./.test(text)) banned = true;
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
  if (banned) {
    console.error("a retired label is on a page");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
