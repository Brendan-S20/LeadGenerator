/**
 * Visual proof for /account/social (issue #179): the real page view in each
 * of its states, driven through the real connect flow on the fake Meta, then
 * shot with Playwright at 390 and 1280. Exits non-zero if any state scrolls
 * sideways at either width, or if a token shape appears in the HTML.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-social.tsx
 */
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { SocialAccountsView, socialMessage } from "@/app/control/account/social/view";
import { finishSocialConnect, markSocialReconnectNeeded, disconnectSocial } from "@/app/_lib/social/connect";
import { ownerSocialView, type OwnerSocialView } from "@/app/_lib/social/views";
import { memorySocialStore } from "@/lib/providers/db/social-connections";
import { fakeMetaProvider } from "@/lib/providers/meta";

const OUT = "out/screenshots/social";
const SHOTS = process.env.SHOTS_DIR ?? ".helm/screenshots/issue-179";
const WIDTHS = [390, 1280];
mkdirSync(OUT, { recursive: true });
mkdirSync(SHOTS, { recursive: true });

const ORIGIN = "https://customerready.app";
const KEY = Buffer.alloc(32, 9);
const PAGE = { pageId: "100200300400500", name: "Woodward Plumbing", instagram: { id: "17841400000000001", username: "woodwardplumbing" } };
const PAGE_2 = { pageId: "100200300400501", name: "Woodward Plumbing Northside", instagram: null };
const noop = async () => {};

async function states(): Promise<{ name: string; view: OwnerSocialView; message?: string }[]> {
  const out: { name: string; view: OwnerSocialView; message?: string }[] = [];
  const store = memorySocialStore();
  const deps = { store, meta: fakeMetaProvider({ pages: [PAGE] }), key: KEY, enabled: true, log: () => {} };
  out.push({ name: "not-connected", view: await ownerSocialView("t", { store, enabled: true }) });
  await finishSocialConnect({ tenantSlug: "t", code: "code-1", origin: ORIGIN }, deps);
  out.push({ name: "connected", view: await ownerSocialView("t", { store, enabled: true }), message: "connected" });
  await markSocialReconnectNeeded("t", "token_invalid", deps);
  out.push({ name: "reconnect-needed", view: await ownerSocialView("t", { store, enabled: true }) });
  await disconnectSocial("t", deps);
  out.push({ name: "disconnected", view: await ownerSocialView("t", { store, enabled: true }), message: "disconnected" });
  const two = { ...deps, meta: fakeMetaProvider({ pages: [PAGE, PAGE_2] }) };
  await finishSocialConnect({ tenantSlug: "t", code: "code-2", origin: ORIGIN }, two);
  out.push({ name: "choose", view: await ownerSocialView("t", { store, enabled: true }), message: "choose" });
  out.push({ name: "unavailable", view: { kind: "unavailable" } });
  return out;
}

async function main(): Promise<void> {
  const all = await states();
  for (const s of all) {
    const body = renderToStaticMarkup(<SocialAccountsView view={s.view} connectAction={noop} chooseAction={noop} disconnectAction={noop} message={socialMessage(s.message)} />);
    if (/EAA[A-Za-z0-9]+|code-[A-Za-z0-9-]+/.test(body)) {
      console.error(`${s.name}: a token shape reached the HTML`);
      process.exitCode = 1;
    }
    const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Social ${s.name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body class="np">${body}</body></html>`;
    writeFileSync(join(OUT, `${s.name}.html`), html, "utf8");
  }
  const { chromium } = await import("playwright");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  const browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  const page = await (await browser.newContext({ deviceScaleFactor: 2 })).newPage();
  for (const s of all) {
    await page.goto(`file://${join(process.cwd(), OUT, `${s.name}.html`)}`, { waitUntil: "load" });
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 });
      await page.screenshot({ path: join(SHOTS, `${s.name}-${width}.png`), fullPage: true });
      const doc = await page.evaluate(() => document.documentElement.scrollWidth);
      console.log(`${s.name} ${width}: page scrollWidth=${doc}`);
      if (doc > width) process.exitCode = 1;
    }
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
