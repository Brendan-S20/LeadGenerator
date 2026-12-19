/**
 * Render proof for a published town page (issue #487). Seeds a Growth build with one
 * made-up town entry (fixture models, temp file stores, no network, no secrets), runs
 * the REAL site route through the REAL publish gate, and screenshots the town page at
 * 390 and 1280. It exits nonzero when the page is not a 200, scrolls sideways, lacks
 * the Call bar, carries an sms: link without a texting number, or loads any file from
 * another host (the public commitments).
 *
 *   DATA_BACKEND=files npx tsx --tsconfig scripts/tsconfig.screenshot.json --require ./scripts/asset-stub.cjs scripts/screenshot-town-page.ts [outDir]
 */
import { mkdirSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { approveIndexing } from "@/app/_lib/indexing/approve";
import { townEntry } from "@/lib/pipeline/town-pages.fixture";
import { GET } from "@/app/site/[[...path]]/route";

const SLUG = "vandenberg-roofing";
const HOST = `${SLUG}.customerready.app`;
const PATH = "/areas/harper-woods";
const AT = new Date("2026-11-10T20:00:00.000Z");
const out = process.argv[2] ?? join(process.cwd(), ".helm", "screenshots", "issue-487-town-page");

const dir = mkdtempSync(join(tmpdir(), "town-shot-"));
for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"]) process.env[k] = join(dir, k);
process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const req = (path: string) =>
  new NextRequest(new URL(`http://${HOST}${path}`), {
    headers: new Headers({ host: HOST, "x-northlight-host": HOST, "x-northlight-slug": SLUG, [INDEXABLE_HEADER]: "1" }),
  });

async function main(): Promise<void> {
  useFixtureModels();
  await overwriteSubscription(activePlan(SLUG, { tier: "growth" }));
  await saveProspect({ slug: SLUG, facts: { ...vandenbergFacts(), townEvidence: [townEntry("Harper Woods")] }, proof: ownerSuppliedProof() });
  const first = await GET(new NextRequest(new URL(`http://${HOST}/`), { headers: new Headers({ host: HOST, "x-northlight-slug": SLUG }) }), params("/"));
  console.log("build request", first.status);
  const rev = await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT });
  if (rev !== "recorded") throw new Error(`review not recorded: ${String(rev)}`);
  const pub = await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT });
  if (!pub.ok) throw new Error(`publish refused: ${JSON.stringify(pub)}`);
  await approveIndexing(SLUG, "operator:op_1");

  mkdirSync(out, { recursive: true });
  const problems: string[] = [];
  const foreign = new Set<string>();
  const browser = await chromium.launch();
  try {
    for (const [name, width, height] of [["phone", 390, 844], ["laptop", 1280, 800]] as const) {
      const page = await browser.newPage({ viewport: { width, height } });
      // Every request to the site host is answered by the real route; anything else is a third-party file.
      await page.route("**/*", async (route) => {
        const u = new URL(route.request().url());
        if (u.host !== HOST) {
          foreign.add(u.href);
          return route.abort();
        }
        const res = await GET(req(u.pathname + u.search), params(u.pathname));
        const body = Buffer.from(await res.arrayBuffer());
        return route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers.entries()), body });
      });
      const resp = await page.goto(`http://${HOST}${PATH}`, { waitUntil: "load" });
      if (resp?.status() !== 200) problems.push(`${name}: status ${resp?.status()}`);
      const m = await page.evaluate(() => ({
        overflow: document.documentElement.scrollWidth > window.innerWidth,
        h1: document.querySelector("h1")?.textContent ?? "",
        tel: !!document.querySelector('.callbar a[href^="tel:"]'),
        sms: !!document.querySelector('a[href^="sms:"]'),
        canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? "",
      }));
      if (m.overflow) problems.push(`${name}: scrolls sideways`);
      if (!m.tel) problems.push(`${name}: no Call bar tel link`);
      if (m.sms) problems.push(`${name}: sms link present`);
      console.log(name, JSON.stringify(m));
      await page.screenshot({ path: join(out, `town-page-${width}.png`) });
      await page.screenshot({ path: join(out, `town-page-${width}-full.png`), fullPage: true });
      await page.close();
    }
  } finally {
    await browser.close();
  }
  if (foreign.size) problems.push(`third-party requests: ${[...foreign].join(", ")}`);
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log(`ok, wrote ${out}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
