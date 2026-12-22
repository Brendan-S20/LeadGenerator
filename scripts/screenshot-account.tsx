/**
 * /account before and after publishing (issue #41), at 390, 820, 1024 and
 * 1440: every portal tab of the real page, signed in through
 * /account/fixture-sign-in as the two invented TEST subscribers ("pending"
 * has not published, "clear" is live). Needs a local dev server in files
 * mode with no env file, seeded and preloaded (see fixture-dev-preload.cjs):
 *
 *   DATA_BACKEND=files npm run portal:fixtures
 *   DATA_BACKEND=files PREVIEW_SHARE_SECRET=<32+ characters, local only> \
 *     NODE_OPTIONS="--require ./scripts/fixture-dev-preload.cjs" npx next dev -p 3100
 *   npx tsx scripts/screenshot-account.tsx
 *
 * Writes out/screenshots/account/<before|after>-<tab>-<width>.png and the
 * page's visible text beside it as .txt. The Next dev indicator is hidden.
 * Exits nonzero if a page scrolls sideways, has a broken image, asks another
 * host for anything, or lacks a section the owner sees.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3100";
const OUT = join(process.cwd(), "out/screenshots/account");
const WIDTHS = [390, 820, 1024, 1440] as const;
const TABS = ["overview", "site", "requests", "photos", "plan", "help"] as const;
const KINDS = [["before", "pending"], ["after", "clear"]] as const;

/** Text each tab must show, so a page missing a section is never committed. */
const MUST: Readonly<Record<string, readonly string[]>> = {
  "before-site": ["Pages for the towns you serve", "Confirm and publish"],
  "after-site": ["Pages for the towns you serve"],
  "before-photos": ["Before and after gallery"],
  "after-photos": ["Before and after gallery"],
  "after-plan": ["Change your plan", "Domain"],
};

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [name, fixture] of KINDS) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const outside: string[] = [];
    // `next dev` loads Vercel Analytics' debug script from their host; a deployment serves it itself.
    await context.route("https://va.vercel-scripts.com/**", (route) => route.abort());
    page.on("request", (r) => {
      if (/^https?:/.test(r.url()) && !r.url().startsWith("https://va.vercel-scripts.com/") && new URL(r.url()).host !== new URL(BASE).host) outside.push(r.url());
    });
    await page.goto(`${BASE}/account/fixture-sign-in?as=${fixture}`, { waitUntil: "load", timeout: 180_000 });
    for (const tab of TABS) {
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${BASE}/account?tab=${tab}`, { waitUntil: "networkidle", timeout: 180_000 });
        await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
        await page.evaluate(() => document.fonts.ready);
        const text = await page.evaluate(() => document.body.innerText);
        const stem = join(OUT, `${name}-${tab}-${width}`);
        writeFileSync(`${stem}.txt`, text, "utf8");
        await page.screenshot({ path: `${stem}.png`, fullPage: true, animations: "disabled" });
        const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
        const broken = await page.evaluate(() => [...document.images].filter((i) => i.complete && i.naturalWidth === 0 && i.loading !== "lazy").length);
        const missing = (MUST[`${name}-${tab}`] ?? []).filter((s) => !text.toLowerCase().includes(s.toLowerCase()));
        console.log(`${name} ${tab} ${width}: scrollWidth=${scrollWidth} brokenImages=${broken} missing=${JSON.stringify(missing)}`);
        if (scrollWidth > width || broken > 0 || missing.length > 0) process.exitCode = 1;
      }
    }
    if (outside.length > 0) {
      console.log(`${name}: requests to other hosts`, outside);
      process.exitCode = 1;
    }
    await context.close();
  }
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
