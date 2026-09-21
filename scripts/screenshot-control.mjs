/**
 * Visual proof for the control-plane elevation pass (sprint 2026-09-21-f).
 * Starts a production server against a seeded prospect, drives the real
 * claim -> magic link -> checkout -> account flow with Playwright (no
 * mocking of the app's own logic), and screenshots each surface at 390 and
 * 1280. Writes to out/screenshots/control/.
 *
 *   node scripts/screenshot-control.mjs
 *
 * Requires `npm run build` to have run first. Assumes a seeded prospect at
 * data/prospects/vandenberg-roofing/facts.json (gitignored; copy it from
 * src/lib/pipeline/__fixtures__/vandenberg-roofing/facts.json for a local
 * run).
 */
import { chromium } from "playwright";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PORT = 3177;
const BASE = `http://localhost:${PORT}`;
const OUT = "out/screenshots/control";
mkdirSync(OUT, { recursive: true });

const env = {
  ...process.env,
  PORT: String(PORT),
  ACCOUNT_MAGIC_LINK_SECRET: "screenshot-run-account-magic-link-secret-0000",
  PREVIEW_SHARE_SECRET: "screenshot-run-preview-share-secret-0000000000",
  NORTHLIGHT_INTEREST_DIR: "out/tmp-interest",
};

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try {
      const res = await fetch(BASE, { headers: { host: "localhost" } });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error("server did not come up in time");
}

async function launch() {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  try {
    if (existsSync(explicit)) return await chromium.launch({ executablePath: explicit });
  } catch {
    // fall through
  }
  return await chromium.launch();
}

async function latestOutboxLink(template) {
  const dir = "data/outbox";
  for (let i = 0; i < 20; i++) {
    const files = readdirSync(dir)
      .filter((f) => f.includes(template))
      .sort();
    const last = files.at(-1);
    if (last) {
      const record = JSON.parse(readFileSync(join(dir, last), "utf8"));
      return record.data.linkUrl;
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no ${template} outbox record appeared`);
}

async function shoot(page, name) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/${name}-390.png`, fullPage: true });
  const w390 = await page.evaluate(() => document.documentElement.scrollWidth);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `${OUT}/${name}-1280.png`, fullPage: true });
  const w1280 = await page.evaluate(() => document.documentElement.scrollWidth);

  console.log(`${name}: scrollWidth 390=${w390} 1280=${w1280}`);
}

spawn("bash", ["-c", `fuser -k ${PORT}/tcp 2>/dev/null; exit 0`], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 500));

const server = spawn("npx", ["next", "start", "-p", String(PORT)], { env, stdio: "inherit" });

try {
  await waitForServer();
  const browser = await launch();
  const context = await browser.newContext({ deviceScaleFactor: 2 });
  const page = await context.newPage();
  page.setDefaultTimeout(15000);

  // 1. Landing page.
  await page.goto(BASE, { waitUntil: "load" });
  await shoot(page, "01-landing");

  // 2. Claim page.
  await page.goto(`${BASE}/claim/vandenberg-roofing`, { waitUntil: "load" });
  await shoot(page, "02-claim");

  // Drive the real flow: request a magic link, follow it, choose Growth,
  // approve the fake checkout. Every step is the app's own logic; nothing
  // here is stubbed. Server Actions submit through client-side React, so
  // waits are on the resulting DOM/URL, not on a hard "load" event.
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.fill("#email", "owner@vandenberg-screenshot.example");
  await page.click("button[type=submit]");
  await page.waitForSelector("text=Check your email");

  const link = await latestOutboxLink("magic_link");
  const url = new URL(link);
  await page.goto(`${BASE}${url.pathname}${url.search}`, { waitUntil: "load" });
  await page.waitForURL(/\/account/);
  await page.waitForLoadState("networkidle");

  // Choose Growth (the highlighted tier) -> redirects to fake checkout.
  try {
    await page.click('li[data-tier=growth] form button[type=submit]', { timeout: 8000 });
  } catch (err) {
    console.error("DEBUG account page HTML:\n", await page.content());
    await page.screenshot({ path: `${OUT}/debug-account.png`, fullPage: true });
    throw err;
  }
  await page.waitForURL(/\/checkout\/fake\//);
  await page.waitForSelector("text=TEST MODE");
  await shoot(page, "03-checkout");

  // Approve, TEST MODE -> redirects back to /account, state "active".
  await page.click("form button[type=submit]");
  await page.waitForURL(/\/account$/);
  await page.waitForSelector("text=Billed in test mode");
  await shoot(page, "04-account-active");

  await browser.close();
  console.log("done");
} finally {
  server.kill("SIGTERM");
  spawn("bash", ["-c", `fuser -k ${PORT}/tcp 2>/dev/null; exit 0`], { stdio: "ignore" });
}
