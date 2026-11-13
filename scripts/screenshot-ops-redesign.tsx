/**
 * Visual proof for issue #169: the six-destination shell, Home with items and
 * empty, and the wrapped pages (Businesses with the prospect list, Requests,
 * the Work queue with change requests, Media, Settings with service health).
 *
 * No server and no database. The pages are the page components the app
 * renders, with the real CSS, over seeded, invented data; the lockup is
 * inlined so a file:// page can draw it. Shoots 390 and 1280 and exits
 * nonzero if any page scrolls sideways, if any page draws more than one
 * destination as current, or if a retired label appears.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-ops-redesign.tsx
 *
 * Writes out/screenshots/ops-redesign/<name>.html and
 * .helm/screenshots/issue-169/<name>-<width>.webp and .png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import sharp from "sharp";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OpsShell } from "@/app/control/ops/_components/shell";
import { EmptyState, PageHead } from "@/app/control/ops/_components/page-head";
import { AccessNote } from "@/app/control/ops/_components/access-note";
import { Diagnostics } from "@/app/control/ops/_components/home-sections";
import { DASHBOARD_CSS, ServiceHealth } from "@/app/control/ops/_components/dashboard-sections";
import { fixtureHealth, proofDocument, renderHomeBody } from "@/app/control/ops/_components/home-fixture";
import { FLAGS_OFF, type DestinationId } from "@/app/control/ops/_components/ops-nav";
import { TableRegion } from "@/app/control/ops/_components/table-region";
import { bucketCounts, PROSPECTS_CSS, ProspectsTable, StatusFilter, type ProspectListRow } from "@/app/control/ops/prospects/prospects-table";
import { ChangeRequestQueue } from "@/app/control/ops/change-requests/queue";
import { loadSiteStatuses } from "@/app/_lib/ops/site-status";
import { prospectStageOf } from "@/app/_lib/ops/prospect-status";
import { businessDayDueDate, changeRequestUrgency } from "@/app/_lib/change-requests/allowance";
import type { OpsChangeRequestRow } from "@/app/_lib/ops/change-requests";
import type { ProspectRow } from "@/app/_lib/ops/prospects";
import type { PublishState, PublishStore } from "@/app/_lib/publish/store";
import type { SubscriptionRecord } from "@/app/_lib/billing/store";
import type { FactsGateKind } from "@/app/_lib/status/model";
import type { ChangeRequestRow, PublishEventRow, TenantDomainRow } from "@/lib/providers/db/types";
import type { TierId } from "@/lib/providers/billing";

const OUT = "out/screenshots/ops-redesign";
const SHOTS = ".helm/screenshots/issue-169";
const WIDTHS = [390, 1280] as const;
const AT = "2026-11-03T15:00:00.000Z";
const NOW = new Date("2026-11-11T15:00:00.000Z");
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const LOGO = `data:image/webp;base64,${readFileSync(join(process.cwd(), "public/brand/customerready-lockup.webp")).toString("base64")}`;
const WRITE = { operator: { displayName: "Brendan" } };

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

function changeRequest(slug: string, summary: string, requestedAt: string, status: ChangeRequestRow["status"] = "received"): ChangeRequestRow {
  return { id: `cr-${slug}-${requestedAt.slice(8, 10)}`, slug, requestedBy: `acct_${slug}`, summary, pagePath: "/", detail: null, status, requestedAt, statusChangedAt: null, createdAt: requestedAt, closedByEditId: null };
}

function opsRow(r: ChangeRequestRow, tier: TierId): OpsChangeRequestRow {
  const due = businessDayDueDate(new Date(r.requestedAt), tier);
  return { request: r, tier, dueAt: due.toISOString(), urgency: changeRequestUrgency(due, NOW), edits: [] };
}

function shell(active: DestinationId, body: React.ReactNode): string {
  return renderToStaticMarkup(
    <OpsShell active={active} logoSrc={LOGO}>
      {body}
    </OpsShell>,
  );
}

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

  const businesses = shell(
    "businesses",
    <main>
      <style>{PROSPECTS_CSS}</style>
      <PageHead
        current="/ops/businesses"
        title="Businesses"
        purpose="Every business we hold a record for, with its stage, what a visitor gets at its address, and its billing. Open one for its full record."
        aside={
          <>
            <span className="ops-note">{all.length} records</span>
            <AccessNote write={WRITE} pageHasActions={false} />
          </>
        }
        flags={FLAGS_OFF}
      />
      <StatusFilter current={null} counts={bucketCounts(all)} />
      <TableRegion id="prospects" note="Seeded, invented records for the screenshot. Site says what a visitor to the public address gets; Billing is the subscription record's own words.">
        <ProspectsTable rows={all} />
      </TableRegion>
    </main>,
  );

  const requests = shell(
    "requests",
    <main>
      <PageHead
        current="/ops/requests"
        title="Start requests"
        purpose="Every request from the public form, newest first. Create a prospect record to start work on one."
        aside={<span className="ops-note">0 requests</span>}
        flags={FLAGS_OFF}
      />
      <EmptyState title="No start requests yet." next="A request arrives here when someone submits the Request your site form on /start. Interest submissions from the old landing form are under Interest." />
    </main>,
  );

  const queue = [
    opsRow(changeRequest("dunmore-roofing", "Swap the hero photo for the new truck", "2026-11-02T17:00:00.000Z"), "foundation"),
    opsRow(changeRequest("brackwell-plumbing", "Add Saturday hours to the contact page", "2026-11-09T17:00:00.000Z", "in_progress"), "growth"),
    opsRow(changeRequest("elsing-electric", "Fix the service area list", "2026-11-10T16:00:00.000Z"), "command"),
  ].sort((a, b) => a.dueAt.localeCompare(b.dueAt));
  const work = shell("work", <ChangeRequestQueue rows={queue} write={true} csrf="screenshot" />);

  const media = shell(
    "media",
    <main>
      <PageHead
        current="/ops/media"
        title="Stock library"
        purpose="Every stock photo by pack and subject, with the rule that applies before it is approved. Approve, reject or withdraw from the row."
        flags={FLAGS_OFF}
      />
      <EmptyState title="No stock library in files mode." next="The library reads from the database. Run with DATA_BACKEND=postgres to review photos; owner uploads and the gallery are under the tabs above." href="/ops/media/uploads" label="Open owner uploads" />
    </main>,
  );

  const settings = shell(
    "settings",
    <main>
      <PageHead
        current="/ops/settings/health"
        title="Service health"
        purpose="Whether alerts, transactional email and every visitor form deliver, and what to do when one does not."
        flags={FLAGS_OFF}
      />
      <ServiceHealth view={fixtureHealth()} />
      <Diagnostics summary="Technical details">
        <h3>Data backend</h3>
        <p className="ops-note">
          DATA_BACKEND is <span className="ops-mono">postgres</span>. Seeded for the screenshot.
        </p>
      </Diagnostics>
    </main>,
  );

  const pages = [
    { name: "home-items", html: proofDocument("Home", renderHomeBody("items", LOGO)) },
    { name: "home-empty", html: proofDocument("Home, empty", renderHomeBody("empty", LOGO)) },
    { name: "businesses", html: proofDocument("Businesses", businesses, PROSPECTS_CSS) },
    { name: "requests", html: proofDocument("Requests", requests) },
    { name: "work", html: proofDocument("Work queue", work) },
    { name: "media", html: proofDocument("Media", media) },
    { name: "settings-health", html: proofDocument("Settings, service health", settings, DASHBOARD_CSS) },
  ];
  for (const p of pages) writeFileSync(join(OUT, `${p.name}.html`), p.html, "utf8");

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {}).catch(() => chromium.launch());
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  let overflow = false;
  let banned = false;
  let currents = false;
  for (const p of pages) {
    await page.goto(`file://${join(process.cwd(), OUT, `${p.name}.html`)}`, { waitUntil: "load" });
    const text = await page.evaluate(() => document.body.innerText);
    if (/Published \/ live/i.test(text) || /Read only\./.test(text)) banned = true;
    const current = await page.$$eval(".ops-nav a[aria-current='page']", (els) => els.length);
    if (current !== 1) currents = true;
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      if (scrollWidth > width) overflow = true;
      const png = await page.screenshot({ fullPage: true });
      writeFileSync(join(SHOTS, `${p.name}-${width}.png`), png);
      await sharp(png).webp({ quality: 80 }).toFile(join(SHOTS, `${p.name}-${width}.webp`));
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth}`);
    }
  }
  await browser.close();
  if (overflow) {
    console.error("A page scrolls sideways.");
    process.exit(1);
  }
  if (banned) {
    console.error("A retired label is on a page.");
    process.exit(1);
  }
  if (currents) {
    console.error("A page marks zero or more than one destination as current.");
    process.exit(1);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
