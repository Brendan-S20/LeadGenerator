/**
 * Visual proof for the Publishing block (issue #98): the readiness dry run,
 * Publish and Take offline, plus the public removal request page and the ops
 * queue. Like scripts/screenshot-generation.tsx it stands no server up behind
 * the operator gate. It runs the REAL `publishReadiness`, `publishOutreach`
 * and `unpublishTenant` against the vandenberg fixture replay in a temp files
 * store, and renders the REAL `PublishingBlock` and `PublishingControls` with
 * the page's CSS, in four states:
 *
 *   blocked  the fixture as recorded, PUBLISH_LIVE false (today)
 *   ready    an empty proof feed and the hold lifted in the deps only, to show
 *            what the block looks like once Brendan turns PUBLISH_LIVE on
 *   live     after an outreach publish
 *   offline  after Take offline at the business's request
 *
 * Shoots 390, 820, 1024 and 1440 and exits nonzero if a page scrolls sideways.
 * The CSRF token is a fixed placeholder. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-publishing.tsx
 *
 * Writes .helm/screenshots/issue-98/<name>-<width>.png.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { SITE_CHROME_CSS } from "@/app/control/_components/site-chrome";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { START_CSS } from "@/app/control/start/start-css";
import { PublishingBlock, SECTION_CSS } from "@/app/control/ops/prospects/[slug]/sections";
import { PublishingControls } from "@/app/control/ops/prospects/[slug]/publishing-controls";
import { publishingBanner } from "@/app/control/ops/prospects/[slug]/publishing-copy";
import { TAKEDOWN_COPY } from "@/app/control/takedown/[slug]/copy";
import { TakedownForm } from "@/app/control/takedown/[slug]/takedown-form";
import { emptySubscription } from "@/app/_lib/billing/store";
import { publishOutreach, publishReadiness, type OutreachDeps, type Readiness } from "@/app/_lib/publish/outreach";
import { unpublishTenant } from "@/app/_lib/publish/publish";
import { filesPublishStore, type PublishStore } from "@/app/_lib/publish/store";
import { builtServed, stubSource, vandenbergFacts, vandenbergProof } from "@/app/_lib/publish/testing";
import type { TenantExtras } from "@/app/_lib/ops/tenant-detail";
import type { ProofFeed } from "@/lib/schemas/site";

const OUT = ".helm/screenshots/issue-98";
const HTML = join(OUT, "html");
mkdirSync(HTML, { recursive: true });
const SLUG = "vandenberg-roofing";
const CSRF = "PLACEHOLDER_CSRF_TOKEN";
const WIDTHS = [390, 820, 1024, 1440] as const;
const AT = new Date("2026-10-28T19:00:00.000Z");

async function publishingView(store: PublishStore): Promise<NonNullable<TenantExtras["publishing"]>> {
  const [state, last, review] = await Promise.all([store.state(SLUG), store.latestEvent(SLUG), store.latestReview(SLUG)]);
  return { kind: "read", status: state.status, publishedAt: state.publishedAt, last, review: review ?? null };
}

function opsDoc(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${SECTION_CSS}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

function block(store: PublishStore, readiness: Readiness, banner: string | null, write = true): Promise<string> {
  return publishingView(store).then((publishing) =>
    renderToStaticMarkup(
      <main>
        <div className="ops-head">
          <h1 className="ops-mono ops-slug">{SLUG}</h1>
          <span className="ops-note" style={{ margin: 0 }}>
            {write ? "Write-capable operator." : "Read only."}
          </span>
        </div>
        <PublishingBlock extras={{ publishing } as TenantExtras} />
        <PublishingControls slug={SLUG} readiness={readiness} write={write ? { csrf: CSRF } : null} banner={banner} />
      </main>,
    ),
  );
}

async function main(): Promise<void> {
  const pages: string[] = [];
  const save = (name: string, html: string) => {
    writeFileSync(join(HTML, `${name}.html`), html, "utf8");
    pages.push(name);
  };

  // blocked: the recorded fixture, the real flag.
  const recorded = { slug: SLUG, facts: vandenbergFacts(), proof: vandenbergProof() };
  const recordedServed = await builtServed(SLUG, recorded);
  const blockedStore = filesPublishStore({ publishRoot: mkdtempSync(join(tmpdir(), "shots-pub-")) });
  const blockedDeps: OutreachDeps = { store: blockedStore, source: stubSource({ record: recorded, served: recordedServed }), subscription: async (s) => emptySubscription(s), factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT };
  await publishOutreach(SLUG, "operator:op_dana", blockedDeps);
  save("01-blocked", opsDoc("Publishing blocked", await block(blockedStore, await publishReadiness(SLUG, blockedDeps), publishingBanner("refused_launch_hold"))));
  save("01b-blocked-readonly", opsDoc("Publishing read only", await block(blockedStore, await publishReadiness(SLUG, blockedDeps), null, false)));

  // ready: an empty proof feed, the hold lifted in the deps only.
  const clean = { slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed };
  const cleanServed = await builtServed(SLUG, clean);
  const store = filesPublishStore({ publishRoot: mkdtempSync(join(tmpdir(), "shots-pub-")) });
  const deps: OutreachDeps = { ...blockedDeps, live: true, store, source: stubSource({ record: clean, served: cleanServed }) };
  save("02-ready", opsDoc("Publishing ready", await block(store, await publishReadiness(SLUG, deps), null)));

  // live: after the outreach publish.
  const out = await publishOutreach(SLUG, "operator:op_dana", deps);
  if (!out.ok) throw new Error(`outreach publish refused: ${out.reason}`);
  save("03-live", opsDoc("Publishing live", await block(store, await publishReadiness(SLUG, deps), publishingBanner("published_outreach"))));

  // offline: Take offline at the business's request.
  if ((await unpublishTenant(SLUG, "owner_takedown_request", "operator:op_dana", { store, now: () => AT })) !== "unpublished") throw new Error("take offline failed");
  save("04-offline", opsDoc("Publishing offline", await block(store, await publishReadiness(SLUG, deps), publishingBanner("offline_owner_takedown_request"))));

  // The public removal request page, as the control host renders its body.
  const form = renderToStaticMarkup(
    <main className="st">
      <div className="np-container">
        <div className="st-body">
          <header className="st-intro">
            <h1 className="st-title">{TAKEDOWN_COPY.heading}</h1>
            <p className="np-lead st-lead">{TAKEDOWN_COPY.lead}</p>
          </header>
          <TakedownForm action={async () => ({ status: "idle" })} honeypot="company_url" />
        </div>
      </div>
    </main>,
  );
  save(
    "05-takedown-form",
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${TAKEDOWN_COPY.title}</title><style>${PRODUCT_SURFACE_CSS}${SITE_CHROME_CSS}${START_CSS}</style></head><body class="np">${form}</body></html>`,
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
