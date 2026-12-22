/**
 * Visual proof for the owner's Domain card on /account (issue #42, ADR-0035).
 *
 * Files mode has no domain table, so /account hides the Domain section there
 * (`unsupported`), and postgres mode would reach the live database. This
 * script stands neither up. It runs the real owner functions
 * (`connectOwnerDomain`, `checkOwnerDomain`, `ownerDomainView`) over the
 * in-memory fake Db with a scripted domains provider, moves the domain
 * through each state, renders the real `DomainSection` with the real CSS,
 * and shoots each state at 390, 820, 1024 and 1440 with Playwright. It exits
 * nonzero if any page scrolls sideways. No network, no server, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-domain.tsx
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-domain.tsx --html-only
 *
 * Writes out/screenshots/domain/<state>.html and <state>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { DOMAIN_CSS, DomainSection, domainMessage } from "@/app/control/account/domain";
import { checkOwnerDomain, connectOwnerDomain, ownerDomainView, type DomainDeps, type OwnerDomainView } from "@/app/_lib/domains/owner";
import type { PublishState } from "@/app/_lib/publish/store";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import type { DnsRecord, DomainProvider, DomainStatus, SslStatus } from "@/lib/providers/domains";

const OUT = "out/screenshots/domain";
const WIDTHS = [390, 820, 1024, 1440] as const;
const SLUG = "vandenberg-roofing";
const DOMAIN = "vandenbergroofing.example";
const NOW = new Date("2026-10-17T21:00:00.000Z");
const PUBLISHED: PublishState = { status: "live", publishedAt: "2026-10-17T20:00:00.000Z" };
mkdirSync(OUT, { recursive: true });

/** The records Vercel's config endpoints would recommend, with a project-specific CNAME like a real answer. */
const RECORDS: DnsRecord[] = [
  { type: "A", name: "@", value: "76.76.21.21" },
  { type: "CNAME", name: "www", value: "d1a2b3c4e5f60718.vercel-dns-017.com" },
];
const TXT: DnsRecord = { type: "TXT", name: "_vercel", value: "vc-domain-verify=vandenbergroofing.example,3f9a1c2b7d" };

/** A scripted provider: whatever `script` says is what Vercel "reports" on the next attach or check. */
const script: { status: DomainStatus; ssl: SslStatus; txt: boolean } = { status: "pending", ssl: "pending", txt: false };
const provider: DomainProvider = {
  async attach(domain) {
    return { domain, status: script.status, ssl: script.ssl, records: script.txt ? [...RECORDS, TXT] : RECORDS };
  },
  async check(domain) {
    return this.attach(domain);
  },
  async remove() {},
};

async function main(): Promise<void> {
  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  if (!orgId) throw new Error("fake Db has no North organization");
  await db.tenants.insert({ orgId, slug: SLUG });

  let publish: PublishState = PUBLISHED;
  let serving = false;
  const deps: DomainDeps = {
    table: db.tenantDomains,
    provider,
    now: () => NOW,
    publishState: async () => publish,
    resolve: async () => (serving ? SLUG : null),
  };
  const livePlan = { state: "active" as const, live: true };
  const testPlan = { state: "active" as const, live: false };
  const shots: { name: string; view: OwnerDomainView; message?: string }[] = [];
  const shoot = async (name: string, sub: typeof livePlan = livePlan, message?: string) => {
    shots.push({ name, view: await ownerDomainView(SLUG, sub, deps), message });
  };

  // Before the site is live, then a live site on a test-mode plan (today, with billing in test mode).
  publish = { status: "preview", publishedAt: null };
  await shoot("01-not-yet-site-not-live");
  publish = PUBLISHED;
  await shoot("02-not-yet-test-mode-plan", testPlan);
  // Live site, live plan, no domain: the form, and the form with an error line.
  await shoot("03-connect-form");
  await shoot("04-connect-form-invalid", livePlan, domainMessage("invalid"));

  // Connect, then Check again through each state Vercel can report.
  const connected = await connectOwnerDomain(SLUG, "acct_demo", livePlan, `https://www.${DOMAIN}/`, deps);
  if (!connected.ok) throw new Error(`connect refused: ${connected.reason}`);
  await shoot("05-waiting-for-dns");
  const step = async (name: string, next: Partial<typeof script>, serves = false) => {
    Object.assign(script, next);
    serving = serves;
    const r = await checkOwnerDomain(SLUG, "acct_demo", livePlan, deps);
    if (!r.ok) throw new Error(`check refused at ${name}: ${r.reason}`);
    await shoot(name);
  };
  await step("06-checking-txt", { status: "verifying", txt: true });
  await step("07-needs-a-fix", { status: "misconfigured", txt: false });
  await step("08-ssl-pending", { status: "verified", ssl: "pending" }, true);
  await step("09-ssl-failed", { status: "verified", ssl: "failed" }, true);
  await step("10-ssl-issued-not-serving", { status: "verified", ssl: "issued" }, false);
  await step("11-connected-live-with-ssl", { status: "verified", ssl: "issued" }, true);

  for (const s of shots) {
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <DomainSection view={s.view} connectAction={async () => {}} checkAction={async () => {}} removeAction={async () => {}} message={s.message} />
      </main>,
    );
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Domain ${s.name}</title><style>${PRODUCT_SURFACE_CSS}${DOMAIN_CSS}</style></head><body class="np">${body}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
    console.log(`${s.name}: ${s.view.kind === "connected" ? `${s.view.row.status}, ssl ${s.view.row.ssl}, serving ${s.view.serving}` : s.view.kind}`);
  }
  if (process.argv.includes("--html-only")) return;

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  for (const s of shots) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(OUT, `${s.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${scrollWidth}`);
      if (scrollWidth > width) process.exitCode = 1;
    }
  }
  await browser.close();
  console.log("done");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
