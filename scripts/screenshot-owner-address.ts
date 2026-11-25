/**
 * Visual proof for issue #227, the owner address step: /account with the step
 * empty, with the PO box error, and after saving, then the site footer after
 * the rebuild, at 390 and 1440.
 *
 * A real `next dev`, files backend only, every store in a fresh temp
 * directory. The tenant is a fixture (the vandenberg replay's own facts with
 * the street taken out, under a fixture slug), never a production tenant, and
 * the street typed is the fixture's own. No Supabase env reaches the server
 * (unset below). The session is written straight to the files session store,
 * so no magic link is minted or opened. The rebuild is the fixture replay
 * (no model spend). The preview secret is a throwaway for this local process.
 *
 *   npx tsx --tsconfig scripts/tsconfig.screenshot.json scripts/screenshot-owner-address.ts
 */
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SHOTS = ".helm/screenshots/issue-227-owner-address";
const WIDTHS = [390, 1440];
const SLUG = "fixture-owner-address-roofing";
const PORT = 3227;
const ROOT = "customerready.app";

const dir = mkdtempSync(join(tmpdir(), "nl-shots-227-"));
const ENV: Record<string, string> = {
  DATA_BACKEND: "files",
  NORTHLIGHT_ACCOUNTS_DIR: join(dir, "accounts"),
  NORTHLIGHT_SESSIONS_DIR: join(dir, "accounts/sessions"),
  NORTHLIGHT_PROSPECTS_DIR: join(dir, "prospects"),
  NORTHLIGHT_SITES_DIR: join(dir, "sites"),
  NORTHLIGHT_SUBSCRIPTIONS_DIR: join(dir, "subscriptions"),
  NORTHLIGHT_FACT_CONFIRM_DIR: join(dir, "facts"),
  NORTHLIGHT_PUBLISH_DIR: join(dir, "publish"),
  NORTHLIGHT_INDEXING_DIR: join(dir, "indexing"),
  NORTHLIGHT_PHOTOS_DIR: join(dir, "photos"),
  NORTHLIGHT_OUTBOX_DIR: join(dir, "outbox"),
  NORTHLIGHT_INTEREST_DIR: join(dir, "interest"),
  NORTHLIGHT_INTAKE_DIR: join(dir, "intake"),
  NORTHLIGHT_CHECKOUT_CONTEXT_DIR: join(dir, "checkout"),
  NORTHLIGHT_THROTTLE_DIR: join(dir, "throttle"),
  NORTHLIGHT_SUPPRESSION_DIR: join(dir, "suppression"),
  NORTHLIGHT_PURGES_DIR: join(dir, "purges"),
  PREVIEW_SHARE_SECRET: randomBytes(32).toString("hex"),
};
const LIVE_ENV = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY", "DATABASE_URL", "POSTGRES_URL"];

async function waitFor(url: string, ms: number): Promise<void> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      const res = await fetch(url, { redirect: "manual" });
      if (res.status < 500) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  throw new Error(`next dev did not answer ${url}`);
}

async function main(): Promise<void> {
  Object.assign(process.env, ENV);
  for (const k of LIVE_ENV) delete process.env[k];
  mkdirSync(SHOTS, { recursive: true });

  const { BusinessFacts } = await import("@/lib/schemas/site");
  const { parseFixtureProof } = await import("@/lib/pipeline/fixture-proof");
  const { setProviders } = await import("@/lib/providers");
  const { fakeModelProvider } = await import("@/lib/providers/models/fake");
  const { saveProspect, loadProspect, writeStoredSite } = await import("@/app/_lib/sites/store");
  const { buildCandidate } = await import("@/app/_lib/sites/candidate");
  const { emptySubscription, overwriteSubscription } = await import("@/app/_lib/billing/store");
  const { createSession, ACCOUNT_SESSION_COOKIE } = await import("@/app/_lib/accounts/session");
  const { mintPreviewToken } = await import("@/app/_lib/preview-token");
  const { chromium } = await import("playwright");

  const fixtureDir = join(process.cwd(), "src/lib/pipeline/__fixtures__/vandenberg-roofing");
  const fixture = BusinessFacts.parse(JSON.parse(readFileSync(join(fixtureDir, "facts.json"), "utf8")) as unknown);
  const street = fixture.street!;
  const { street: _drop, ...noStreet } = fixture;
  await saveProspect({
    slug: SLUG,
    facts: BusinessFacts.parse(noStreet),
    proof: parseFixtureProof(readFileSync(join(fixtureDir, "proof.json"), "utf8"), join(fixtureDir, "proof.json")),
    vertical: "trades_replacement",
  });
  await overwriteSubscription({ ...emptySubscription(SLUG), state: "claimed", ownerEmail: "owner@example.invalid" });
  const session = await createSession({ accountId: "acct_fixture_owner_227", email: "owner@example.invalid", slug: SLUG });

  const childEnv: NodeJS.ProcessEnv = { ...process.env, PORT: String(PORT), NEXT_TELEMETRY_DISABLED: "1" };
  for (const k of LIVE_ENV) delete childEnv[k];
  const server: ChildProcess = spawn("npx", ["next", "dev", "-p", String(PORT)], {
    env: childEnv,
    stdio: ["ignore", "inherit", "inherit"],
    detached: true,
  });
  const browser = await chromium.launch({ args: [`--host-resolver-rules=MAP ${SLUG}.${ROOT} 127.0.0.1`] });
  try {
    await waitFor(`http://localhost:${PORT}/account`, 180_000);
    const overflow: string[] = [];
    const shoot = async (name: string, act?: (page: import("playwright").Page) => Promise<void>) => {
      for (const width of WIDTHS) {
        const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
        await context.addCookies([{ name: ACCOUNT_SESSION_COOKIE, value: session.id, domain: "localhost", path: "/" }]);
        const page = await context.newPage();
        await page.goto(`http://localhost:${PORT}/account`, { waitUntil: "networkidle" });
        if (act) await act(page);
        const section = page.locator("section.facts");
        await section.waitFor({ timeout: 20_000 }).catch(() => undefined);
        if ((await section.count()) === 0) {
          const text = await page.locator("main").innerText().catch(() => "(no main)");
          throw new Error(`no facts section on /account at ${width}: ${text.slice(0, 600)}`);
        }
        await section.scrollIntoViewIfNeeded();
        if ((await page.evaluate(() => document.documentElement.scrollWidth)) > width) overflow.push(`${name}@${width}`);
        await section.screenshot({ path: join(SHOTS, `${name}-${width}.png`) });
        await context.close();
      }
    };

    await shoot("01-account-step-empty");
    await shoot("02-account-po-box-error", async (page) => {
      await page.fill("#owner-street", "P.O. Box 412");
      await Promise.all([page.waitForURL(/address=street_po_box/), page.click("#owner-address button[type=submit]")]);
      await page.waitForLoadState("networkidle");
    });

    // The save, once, through the real form at 390; the after shots read the saved state.
    {
      const context = await browser.newContext({ viewport: { width: 390, height: 900 } });
      await context.addCookies([{ name: ACCOUNT_SESSION_COOKIE, value: session.id, domain: "localhost", path: "/" }]);
      const page = await context.newPage();
      await page.goto(`http://localhost:${PORT}/account`, { waitUntil: "networkidle" });
      await page.fill("#owner-street", street);
      await Promise.all([page.waitForURL(/address=saved/), page.click("#owner-address button[type=submit]")]);
      await context.close();
    }
    const saved = await loadProspect(SLUG);
    if (saved?.facts.street !== street) throw new Error("the save did not land on the facts");
    for (const width of WIDTHS) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
      await context.addCookies([{ name: ACCOUNT_SESSION_COOKIE, value: session.id, domain: "localhost", path: "/" }]);
      const page = await context.newPage();
      await page.goto(`http://localhost:${PORT}/account?address=saved#owner-address`, { waitUntil: "networkidle" });
      const section = page.locator("section.facts");
      if ((await page.evaluate(() => document.documentElement.scrollWidth)) > width) overflow.push(`03@${width}`);
      await section.screenshot({ path: join(SHOTS, `03-account-after-save-${width}.png`) });
      await context.close();
    }

    // The rebuild: the fixture replay over the saved facts, stored as the served version.
    setProviders({
      models: fakeModelProvider(fixtureDir),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const built = await buildCandidate({ slug: SLUG, record: saved, stockPort: null, channel: "fixture-replay", startedAt: new Date() });
    if (built.status !== "built") throw new Error(`the rebuild did not pass QA: ${JSON.stringify(built.qa.findings.filter((f) => f.severity === "blocker").map((f) => f.rule))}`);
    await writeStoredSite(SLUG, built.site);
    const token = await mintPreviewToken(SLUG);
    for (const width of WIDTHS) {
      const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2 });
      const page = await context.newPage();
      await page.goto(`http://${SLUG}.${ROOT}:${PORT}/?k=${token}`, { waitUntil: "networkidle" });
      const html = await page.content();
      const footerCount = (await page.locator("footer").innerText()).split(street).length - 1;
      if (footerCount !== 1) throw new Error(`the footer shows the street ${footerCount} times`);
      if (!html.includes(street)) throw new Error("the street is not on the page");
      if ((await page.evaluate(() => document.documentElement.scrollWidth)) > width) overflow.push(`04@${width}`);
      const footer = page.locator("footer");
      await footer.scrollIntoViewIfNeeded();
      await footer.screenshot({ path: join(SHOTS, `04-site-footer-after-save-${width}.png`) });
      await context.close();
    }
    if (overflow.length > 0) throw new Error(`sideways scroll: ${overflow.join(", ")}`);
    console.log(`shots in ${SHOTS}`);
  } finally {
    await browser.close();
    // The whole group: npx, next and its workers.
    if (server.pid) process.kill(-server.pid, "SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
