/**
 * Visual proof for drafted review replies in /account and /ops (issue #69).
 *
 * Runs the real code with no server, no database and no Google: the memory
 * Business Profile store with reviews built in code, `draftNewReplies`, the
 * owner actions in `owner.ts`, and the real `ReviewRepliesSection` and
 * `ReviewRepliesBlock` with their CSS. The flag is forced on here only; in
 * the product it is false and neither surface reads or renders anything.
 *
 * Every name is made up. Shoots 390 and 1280 and exits nonzero if a page
 * scrolls sideways. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-review-replies.tsx
 *
 * Writes out/screenshots/review-replies/<name>.html and .helm/screenshots/issue-69/<name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OPS_CSS } from "@/app/control/ops/_components/ops-surface";
import { SECTION_CSS } from "@/app/control/ops/prospects/[slug]/sections";
import { ReviewRepliesSection } from "@/app/control/account/review-replies";
import { ReviewRepliesBlock } from "@/app/control/ops/prospects/[slug]/review-replies-block";
import { memoryGbpStore } from "@/app/_lib/gbp/store";
import { memoryReviewRepliesStore } from "@/app/_lib/review-replies/store";
import { draftNewReplies } from "@/app/_lib/review-replies/drafts";
import { approveReply, ownerReplyView, skipReply, turnOnReplies } from "@/app/_lib/review-replies/owner";
import { opsReplyView } from "@/app/_lib/review-replies/ops";
import { replyMessage } from "@/app/_lib/review-replies/copy";
import { fontFileForPath } from "@/lib/design/fonts/serve";

const OUT_HTML = "out/screenshots/review-replies";
const OUT_PNG = ".helm/screenshots/issue-69";
const WIDTHS = [390, 1280] as const;
const SLUG = "cobbanridge-roofing";
const TZ = "America/Detroit";
const NOW = new Date("2026-11-10T15:00:00.000Z");
const OWNER = "acct_demo";
const COMMAND = { state: "active", tier: "command" } as const;
mkdirSync(OUT_HTML, { recursive: true });
mkdirSync(OUT_PNG, { recursive: true });

const noop = async () => {};

async function main(): Promise<void> {
  const gbpStore = memoryGbpStore();
  const replies = memoryReviewRepliesStore();
  let pack = "trades_replacement";
  const deps = { enabled: true, gbpStore, replies, now: () => NOW, allowDraftCopy: true, packOf: async () => pack };
  const connection = await gbpStore.saveConnection({
    tenantSlug: SLUG,
    // The manager model (#160): the ref's account is CustomerReady's manager account; no token is stored.
    ref: { accountId: "1234567890", locationId: "9876543210" },
    inviteId: "00000000-0000-4000-8000-000000000001",
    grantedAt: NOW,
  });
  const at = (d: string) => new Date(`2026-11-${d}T15:00:00.000Z`);
  await gbpStore.replaceReviews(connection.id, [
    { id: "r1", author: "Dana Kowalski", rating: 5, comment: "They replaced our whole roof in two days and cleaned up every nail. The crew was polite and on time both mornings.", createdAt: at("09"), connectionId: connection.id, fetchedAt: NOW },
    { id: "r2", author: "A Google user", rating: 2, comment: "The work looks fine but nobody called to say the crew would be late.", createdAt: at("08"), connectionId: connection.id, fetchedAt: NOW },
    { id: "r3", author: "Lee Park", rating: 4, comment: "", createdAt: at("06"), connectionId: connection.id, fetchedAt: NOW },
    { id: "r4", author: "Sam O.", rating: 5, comment: "Great job on the gutters.", createdAt: at("03"), connectionId: connection.id, fetchedAt: NOW },
    { id: "r5", author: "Pat Lee", rating: 3, comment: "Okay.", createdAt: at("02"), connectionId: connection.id, fetchedAt: NOW },
  ]);

  const pages: { name: string; html: string }[] = [];
  const account = async (name: string, code?: string, subscription: { state: string; tier: string } = COMMAND) => {
    const view = await ownerReplyView(SLUG, subscription as never, deps);
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <ReviewRepliesSection
          view={view}
          saveAction={noop}
          approveAction={noop}
          skipAction={noop}
          turnOnAction={noop}
          turnOffAction={noop}
          message={replyMessage(code)}
          timeZone={TZ}
        />
      </main>,
    );
    pages.push({
      name,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Replies ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${body}</body></html>`,
    });
  };

  // 01: a Growth owner.
  await account("01-growth", undefined, { state: "active", tier: "growth" });
  // 02: Command, connected, drafted replies not yet turned on.
  await account("02-consent");
  if ((await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, deps)) !== "consent_on") throw new Error("consent");
  const run = await draftNewReplies(
    { connection, tier: "command", pack: "trades_replacement", businessName: "Cobbanridge Roofing", services: ["Roof replacement"], ownerEmail: null, accountUrl: "https://customerready.app/account#replies" },
    deps,
  );
  if (run.status !== "drafted") throw new Error(run.status);
  // 03: four drafts waiting.
  await account("03-drafts", "consent_on");
  // 04: the owner wrote a promise; it cannot be approved.
  const r2 = await approveReply(SLUG, COMMAND, { reviewId: "r2", text: "Sorry about that. We will refund the visit and make it right.", userId: OWNER }, deps);
  await account("04-rules", r2);
  // 05: one approved (waiting to post), one skipped, one posted (posting forced through the store for the picture only).
  const r1 = (await replies.get(SLUG, "r1"))!;
  await approveReply(SLUG, COMMAND, { reviewId: "r1", text: `${r1.text}`, userId: OWNER }, deps);
  await skipReply(SLUG, COMMAND, { reviewId: "r5", userId: OWNER }, deps);
  const r4 = (await replies.get(SLUG, "r4"))!;
  await approveReply(SLUG, COMMAND, { reviewId: "r4", text: r4.text, userId: OWNER }, deps);
  const r4a = (await replies.get(SLUG, "r4"))!;
  await replies.swap(r4a, { ...r4a, status: "published", publishedAt: NOW.toISOString(), actionLogId: "0b5c2f1e-1111-4222-8333-444455556666" });
  await account("05-approved", "approved");

  // 05b: the same owner after a downgrade to Growth: the off switch stays.
  await account("05b-downgraded", undefined, { state: "active", tier: "growth" });
  // 05c: a health practice (INV-12).
  pack = "medical_dental";
  await account("05c-health");
  pack = "trades_replacement";

  // 06: the operator's read-only view.
  const opsView = await opsReplyView(SLUG, deps);
  const opsBody = renderToStaticMarkup(
    <main>
      <ReviewRepliesBlock view={opsView} />
    </main>,
  );
  pages.push({
    name: "06-ops",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ops replies</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${SECTION_CSS}</style></head><body class="np"><div class="ops">${opsBody}</div></body></html>`,
  });
  const offBody = renderToStaticMarkup(<main><ReviewRepliesBlock view={{ kind: "off" }} /></main>);
  pages.push({
    name: "07-ops-off",
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Ops replies off</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${SECTION_CSS}</style></head><body class="np"><div class="ops">${offBody}</div></body></html>`,
  });

  for (const p of pages) writeFileSync(join(OUT_HTML, `${p.name}.html`), p.html, "utf8");

  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  await context.route("file:///_fonts/**", async (route) => {
    const body = fontFileForPath(new URL(route.request().url()).pathname);
    if (body) await route.fulfill({ status: 200, contentType: "font/woff2", body });
    else await route.abort();
  });
  const page = await context.newPage();
  for (const p of pages) {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.goto(`file://${join(process.cwd(), OUT_HTML, `${p.name}.html`)}`, { waitUntil: "load" });
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(OUT_PNG, `${p.name}-${width}.png`), fullPage: true });
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth}`);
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
