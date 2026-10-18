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
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";

const PORT = 3177;
const BASE = `http://localhost:${PORT}`;
const OUT = "out/screenshots/control";
mkdirSync(OUT, { recursive: true });

// Every writable store this run touches is redirected into out/ and wiped
// first, so the flow starts from "claimed" every time. Without this the
// second run finds the subscription already active, the tier ladder is not
// on the account page at all, and the run dies at the Growth button.
// `data/prospects` stays where it is: read only seed, never written here.
const RUN_ROOT = "out/tmp-control-run";
rmSync(RUN_ROOT, { recursive: true, force: true });

// Files mode, always, whatever .env.local says: a screenshot run must never
// read or write the live database, reach Stripe, or send real mail. Next does
// not override a variable already set in the environment, so an empty value
// here wins over .env.local and reads as unset. With no Stripe key the
// account page's pause read (`pauseOf`) goes to the in-process billing fake,
// which knows the session this run's fake checkout creates.
const env = {
  ...process.env,
  DATA_BACKEND: "files",
  SUPABASE_URL: "",
  SUPABASE_SERVICE_ROLE_KEY: "",
  NEXT_PUBLIC_SUPABASE_URL: "",
  NEXT_PUBLIC_SUPABASE_ANON_KEY: "",
  STRIPE_SECRET_KEY: "",
  BILLING_LIVE_ENABLED: "",
  NORTHLIGHT_SMTP_HOST: "",
  NORTHLIGHT_SMTP_USER: "",
  NORTHLIGHT_SMTP_PASS: "",
  NORTHLIGHT_SMTP_FROM: "",
  NORTHLIGHT_REPLY_TO: "help@customerready.example",
  PORT: String(PORT),
  ACCOUNT_MAGIC_LINK_SECRET: "screenshot-run-account-magic-link-secret-0000",
  PREVIEW_SHARE_SECRET: "screenshot-run-preview-share-secret-0000000000",
  NORTHLIGHT_INTEREST_DIR: `${RUN_ROOT}/interest`,
  NORTHLIGHT_SUBSCRIPTIONS_DIR: `${RUN_ROOT}/subscriptions`,
  NORTHLIGHT_CHECKOUT_CONTEXT_DIR: `${RUN_ROOT}/subscriptions/checkout`,
  NORTHLIGHT_ACCOUNTS_DIR: `${RUN_ROOT}/accounts`,
  NORTHLIGHT_SESSIONS_DIR: `${RUN_ROOT}/accounts/sessions`,
  // ADR-0034: the publish record (status, review, ledger), kept in the run too.
  NORTHLIGHT_PUBLISH_DIR: `${RUN_ROOT}/publish`,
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
  // The claim flow's registry fake writes the dev outbox, data/outbox/.
  const dir = "data/outbox";
  for (let i = 0; i < 20; i++) {
    const files = (existsSync(dir) ? readdirSync(dir) : [])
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

/**
 * Full-page shots at both widths, plus the measurement that matters more
 * than either: `scrollWidth` must equal the viewport exactly.
 *
 * `fold` also writes a viewport-only capture at each width. The landing
 * page's standing bar is about the *first screen*, which a full-page image
 * scaled to fit cannot be judged from.
 */
async function shoot(page, name, { fold = false } = {}) {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: `${OUT}/${name}-390.png`, fullPage: true });
  if (fold) await page.screenshot({ path: `${OUT}/${name}-fold-390.png` });
  const w390 = await page.evaluate(() => document.documentElement.scrollWidth);

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.screenshot({ path: `${OUT}/${name}-1280.png`, fullPage: true });
  if (fold) await page.screenshot({ path: `${OUT}/${name}-fold-1280.png` });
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
  await shoot(page, "01-landing", { fold: true });

  // 1b. The post-submit register, `?sent=1` (spec 8.7). Reached by URL
  // rather than by posting the form, because the form's own route is the
  // platform-engineer's and a screenshot run should not write interest
  // records into the dev store.
  await page.goto(`${BASE}/?sent=1`, { waitUntil: "load" });
  await shoot(page, "01b-landing-sent");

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

  // 5. Canceled account. The screen where a buyer finds out whether leaving
  // costs him anything, and the one that carries the export pair and the
  // domain sentence (spec 6, canceled state), so it gets looked at.
  await page.click("form button.cancel-btn");
  await page.waitForURL(/canceled=1/);
  await page.waitForSelector("text=Your plan is canceled");
  await shoot(page, "05-account-canceled");

  // 6. CONFIRM step 1. Nothing in the funnel re-cut touches this screen; it
  // is shot because the product surface's palette and body rules are global
  // to every control route, so a change there has to be seen here too.
  await page.goto(`${BASE}/confirm`, { waitUntil: "load" });
  await shoot(page, "06-confirm-start");

  await browser.close();
  console.log("done");
} finally {
  server.kill("SIGTERM");
  spawn("bash", ["-c", `fuser -k ${PORT}/tcp 2>/dev/null; exit 0`], { stdio: "ignore" });
}
