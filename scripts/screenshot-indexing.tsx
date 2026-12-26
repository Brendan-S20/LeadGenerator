/**
 * Visual proof for /ops/indexing (issue #41, ADR-0055): the list, and the
 * approval screen in four states, plus a prospect site page with the
 * approved notice at the top. Like scripts/screenshot-publishing.tsx it
 * stands no server up behind the operator gate: it runs the REAL
 * `publishOutreach`, `approveIndexing`, `revokeIndexing` and
 * `indexingReview` against the vandenberg fixture replay in temp files
 * stores, and renders the REAL `IndexingList` and `IndexingDetail` with the
 * page's CSS:
 *
 *   list        two sites, one approved
 *   unapproved  a live site, QA passed, Approve enabled; read only; and a
 *               write operator who is not the approver
 *   blocked     the recorded fixture (invented composite reviews), QA
 *               blocked, Approve disabled
 *   approved    after Approve, Revoke enabled
 *   revoked     after Revoke
 *   notice      the prospect site's home page with the approved notice at
 *               the top (the flag on in the deps only)
 *
 * Shoots 390 and 1280 and exits nonzero if a page scrolls sideways. The
 * CSRF token is a fixed placeholder. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-indexing.tsx
 *
 * Writes .helm/screenshots/issue-41-indexing/<name>-<width>.png.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { chromium } from "playwright";
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { IndexingDetail, IndexingList } from "@/app/control/ops/indexing/view";
import { indexingBanner } from "@/app/control/ops/indexing/copy";
import { approveIndexing, revokeIndexing } from "@/app/_lib/indexing/approve";
import { indexingReview } from "@/app/_lib/ops/indexing-review";
import { filesIndexingStore } from "@/app/_lib/indexing/store";
import { prospectNoticeLinks, withProspectNotice } from "@/app/_lib/indexing/prospect-notice";
import { publishOutreach, type OutreachDeps } from "@/app/_lib/publish/outreach";
import { readPublishable } from "@/app/_lib/publish/pages";
import { filesPublishStore } from "@/app/_lib/publish/store";
import { emptySubscription } from "@/app/_lib/billing/store";
import { builtServed, stubSource, vandenbergFacts, vandenbergProof } from "@/app/_lib/publish/testing";
import type { ProofFeed } from "@/lib/schemas/site";

const OUT = ".helm/screenshots/issue-41-indexing";
const HTML = join(OUT, "html");
mkdirSync(HTML, { recursive: true });
const SLUG = "vandenberg-roofing";
const CSRF = "PLACEHOLDER_CSRF_TOKEN";
const WIDTHS = [390, 1280] as const;
const AT = new Date("2026-11-10T20:00:00.000Z");

function opsDoc(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}</style></head><body class="np"><div class="ops">${body}</div></body></html>`;
}

async function main(): Promise<void> {
  const pages: string[] = [];
  const save = (name: string, html: string) => {
    writeFileSync(join(HTML, `${name}.html`), html, "utf8");
    pages.push(name);
  };

  // A clean prospect (empty proof feed), published as an outreach site.
  const clean = { slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed };
  const cleanServed = await builtServed(SLUG, clean);
  const publish = filesPublishStore({ publishRoot: mkdtempSync(join(tmpdir(), "shots-idx-")) });
  const indexing = filesIndexingStore({ indexingRoot: mkdtempSync(join(tmpdir(), "shots-idx-")) });
  const source = stubSource({ record: clean, served: cleanServed });
  const outreach: OutreachDeps = { live: true, store: publish, source, subscription: async (s) => emptySubscription(s), factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT };
  const out = await publishOutreach(SLUG, "operator:op_dana", outreach);
  if (!out.ok) throw new Error(`outreach publish refused: ${out.reason}`);
  const deps = { store: indexing, publish, source, now: () => AT, factsGate: async () => ({ kind: "off" as const }) };

  const detail = async (banner: string | null, write = true, approver = true) =>
    opsDoc("Indexing", renderToStaticMarkup(<IndexingDetail review={await indexingReview(SLUG, deps)} write={write ? { csrf: CSRF } : null} approver={approver} banner={banner} />));

  save("02-unapproved", await detail(null));
  save("02b-unapproved-readonly", await detail(null, false));
  save("02c-unapproved-not-approver", await detail(null, true, false));

  // Blocked: the recorded fixture carries invented composite reviews, which the publish gate refuses.
  const recorded = { slug: SLUG, facts: vandenbergFacts(), proof: vandenbergProof() };
  const recordedSource = stubSource({ record: recorded, served: await builtServed(SLUG, recorded) });
  save("03-blocked", opsDoc("Indexing blocked", renderToStaticMarkup(<IndexingDetail review={await indexingReview(SLUG, { ...deps, source: recordedSource })} write={{ csrf: CSRF }} approver banner={indexingBanner("refused_qa_blocked")} />)));

  const approved = await approveIndexing(SLUG, "operator:op_dana", deps);
  if (!approved.ok) throw new Error(`approve refused: ${approved.reason}`);
  save("04-approved", await detail(indexingBanner("approved")));

  // The list, with a second site that is not approved.
  save(
    "01-list",
    opsDoc(
      "Indexing",
      renderToStaticMarkup(
        <IndexingList
          rows={[
            { slug: SLUG, status: "live", approval: await indexing.state(SLUG), outreach: true, listed: false },
            { slug: "lakeshore-roofing", status: "live", approval: { approvedAt: null, approvedBy: null }, outreach: false, listed: false },
          ]}
          unread={false}
        />,
      ),
    ),
  );

  // The prospect site's home page with the approved notice at the top (the flag on, in this script only).
  const read = await readPublishable(SLUG, source);
  if (!read.ok) throw new Error("no publishable site");
  save("06-prospect-notice", withProspectNotice(read.site.pages["/"] as string, clean.facts.displayName, prospectNoticeLinks(SLUG)));

  if ((await revokeIndexing(SLUG, "operator:op_dana", "operator", deps)) !== "revoked") throw new Error("revoke failed");
  save("05-revoked", await detail(indexingBanner("revoked")));

  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }).catch(() => chromium.launch()) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
  let overflow = false;
  for (const name of pages.sort()) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`file://${join(process.cwd(), HTML, `${name}.html`)}`, { waitUntil: "load" });
      await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: name !== "06-prospect-notice" });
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
