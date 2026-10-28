/**
 * Visual proof for the offer banner (issue #67).
 *
 * Runs the real code with no server and no database: `saveOwnerOffer` over the
 * in-memory fake Db, then `serveWithOfferBanner` on a page the pipeline
 * rendered from a fixture (run `npx tsx scripts/preview-demo.ts
 * halvernook-heating-cooling` first), and the real /account `OfferBannerSection`
 * with its CSS. Fonts load from the site's own /_fonts files through a
 * Playwright route, as on a tenant host. Shoots 390 and 1280 and exits
 * nonzero if a page scrolls sideways. No network, no secrets.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-offer.tsx
 *
 * Writes out/screenshots/offer/<name>.html and <name>-<width>.png.
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { OFFER_CSS, OfferBannerSection, offerDraft, offerMessage, type OfferDraft } from "@/app/control/account/offer-banner";
import { serveWithOfferBanner, type OfferServeDeps } from "@/app/_lib/site-offers/banner";
import { ownerOfferView, saveOwnerOffer } from "@/app/_lib/site-offers/store";
import { fontFileForPath } from "@/lib/design/fonts/serve";
import { fakeDb, NORTH_ORG_NAME } from "@/lib/providers/db";
import { loadFixture } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";

const FIXTURE = "halvernook-heating-cooling";
const SLUG = FIXTURE;
const OUT = "out/screenshots/offer";
const PREVIEW = join("out/preview", FIXTURE);
const WIDTHS = [390, 1280] as const;
const NOW = new Date("2026-10-27T18:00:00.000Z");
const TODAY = "2026-10-27";
mkdirSync(OUT, { recursive: true });

async function main(): Promise<void> {
  if (!existsSync(join(PREVIEW, "index.html"))) throw new Error(`run: npx tsx scripts/preview-demo.ts ${FIXTURE}`);
  const facts = BusinessFacts.parse(loadFixture(join(process.cwd(), "src/lib/pipeline/__fixtures__", FIXTURE), "facts.json"));

  const db = fakeDb();
  const orgId = await db.organizations.getIdByName(NORTH_ORG_NAME);
  if (!orgId) throw new Error("fake Db has no North organization");
  await db.tenants.insert({ orgId, slug: SLUG });
  const growth = { state: "active" as const, tier: "growth" as const };
  const ctx = { facts, packId: "trades_emergency" as const, today: TODAY, now: NOW, store: db.siteOffers };
  const deps: OfferServeDeps = { store: () => db.siteOffers, subscription: async () => growth, record: async () => ({ facts, packId: "trades_emergency" }) };

  const pages: { name: string; html: string }[] = [];
  const account = (name: string, view: Awaited<ReturnType<typeof ownerOfferView>>, message?: ReturnType<typeof offerMessage>, draft?: OfferDraft) => {
    const body = renderToStaticMarkup(
      <main className="account np-container-narrow">
        <OfferBannerSection view={view} saveAction={async () => {}} removeAction={async () => {}} message={message} draft={draft} />
      </main>,
    );
    pages.push({
      name,
      html: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Offer ${name}</title><style>${PRODUCT_SURFACE_CSS}${OFFER_CSS}</style></head><body class="np">${body}</body></html>`,
    });
  };

  // /account before any offer, then a refusal with its plain reasons.
  account("01-account-empty", await ownerOfferView(SLUG, growth, TODAY, db.siteOffers));
  const refused = await saveOwnerOffer(
    SLUG,
    growth,
    { offerText: "Up to $200 off a new furnace*", terms: "0% APR for 12 months", startsOn: TODAY, endsOn: "2026-11-30", setBy: "acct_demo" },
    ctx,
  );
  if (refused.ok) throw new Error("the blocked offer was saved");
  account(
    "02-account-refused",
    await ownerOfferView(SLUG, growth, TODAY, db.siteOffers),
    offerMessage(refused.reason, refused.reasons?.join(",")),
    offerDraft({ o_text: "Up to $200 off a new furnace*", o_terms: "0% APR for 12 months", o_start: TODAY, o_end: "2026-11-30" }),
  );

  // The owner's real offer, saved through the same function the server action calls.
  const saved = await saveOwnerOffer(
    SLUG,
    growth,
    { offerText: "$50 off a furnace tune-up", terms: "One per household. Not with other discounts.", startsOn: TODAY, endsOn: "2026-11-30", setBy: "acct_demo" },
    ctx,
  );
  if (!saved.ok) throw new Error(`offer refused: ${saved.reason} ${saved.reasons?.join(",") ?? ""}`);
  account("03-account-showing", await ownerOfferView(SLUG, growth, TODAY, db.siteOffers), offerMessage("saved", undefined));

  // The site as served today, home and an interior page, and the day after the end date.
  for (const [name, file, at] of [
    ["04-site-home", "index.html", NOW],
    ["05-site-tune-ups", "tune-ups.html", NOW],
    ["06-site-home-day-after-end", "index.html", new Date("2026-12-01T18:00:00.000Z")],
  ] as const) {
    const html = await serveWithOfferBanner(readFileSync(join(PREVIEW, file), "utf8"), SLUG, at, deps);
    pages.push({ name, html });
  }

  for (const p of pages) writeFileSync(join(OUT, `${p.name}.html`), p.html, "utf8");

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
    await page.goto(`file://${join(process.cwd(), OUT, `${p.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.evaluate(() => document.fonts.ready);
      const shot = join(OUT, `${p.name}-${width}.png`);
      // The site pages: the first screen is the proof (above the fold on a phone); the account pages: the whole card.
      await page.screenshot({ path: shot, fullPage: p.name.includes("account") });
      const { scrollWidth, bannerBottom } = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        bannerBottom: document.querySelector(".offerbar")?.getBoundingClientRect().bottom ?? null,
      }));
      console.log(`${p.name} ${width}: scrollWidth=${scrollWidth} banner=${bannerBottom === null ? "none" : `bottom ${Math.round(bannerBottom)}px`}`);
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
