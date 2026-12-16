import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { installMemoryTakedownRequestsForTests, memoryTakedownRequests } from "@/app/_lib/takedown/memory";
import { submitTakedown } from "@/app/_lib/takedown/store";

/**
 * Issue #817: React resets a form once its action finishes, so a refused
 * take-down request lost every answer, and "A photo" went back to "The whole
 * site". The real form posts to the real `submitTakedown`, over the in-memory
 * store, with no network.
 */
const ORIGIN = "https://app.test/takedown/alpha-roofing";
const SRC = fileURLToPath(new URL("../../../../", import.meta.url)).replace(/\/$/, "");
const PAGE = '<!doctype html><main id="main"><div id="root"></div></main>';

let js = "";
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { TakedownForm } from "@/app/control/takedown/[slug]/takedown-form";
        const action = (_prev, form) => window.post([...form.entries()]);
        createRoot(document.getElementById("root")).render(<TakedownForm action={action} honeypot="company_url" />);`,
      resolveDir: SRC,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    alias: { "@": SRC },
    define: { "process.env.NODE_ENV": '"development"', "process.env": "{}" },
    logLevel: "silent",
  });
  js = out.outputFiles[0]?.text ?? "";
}, 60_000);

afterEach(() => installMemoryTakedownRequestsForTests(null));

describe.skipIf(!existsSync(chromium.executablePath()))("/takedown form, a refused post", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 30_000);

  async function open(throttled = false) {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.request().url().split("#")[0] === ORIGIN ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort(),
    );
    await page.exposeFunction("post", (entries: [string, string][]) => {
      const form = new FormData();
      for (const [k, v] of entries) form.set(k, v);
      return submitTakedown("alpha-roofing", form, {
        store: memoryTakedownRequests,
        throttle: async () => (throttled ? { ok: false, reason: "rate_limited" } : { ok: true }),
        client: "203.0.113.9",
        known: async () => true,
        noindex: async () => undefined,
        siteMediaIds: async () => new Set(),
      });
    });
    await page.goto(ORIGIN);
    await page.addScriptTag({ content: js });
    await page.locator("form.st-form").waitFor();
    await page.fill("#td-name", "Pat Alpha");
    await page.fill("#td-email", "pat@alpha.example");
    await page.check('input[name="relationship"][value="staff"]');
    await page.check('input[name="scope"][value="photo"]');
    await page.fill("#td-message", "It shows my van.");
    return page;
  }
  const answers = (page: import("playwright").Page) =>
    page.evaluate(() => Object.fromEntries(new FormData(document.querySelector("form.st-form") as HTMLFormElement).entries()));
  const typed = { company_url: "", name: "Pat Alpha", email: "pat@alpha.example", relationship: "staff", scope: "photo", target: "", message: "It shows my van." };

  it("keeps every answer, so the corrected request is still for the photo", { timeout: 20_000 }, async () => {
    const page = await open();
    await page.click("button.st-submit");
    await page.locator('a[href="#td-target"]').waitFor();
    expect(await answers(page)).toEqual(typed);

    await page.fill("#td-target", "the van photo");
    await page.click("button.st-submit");
    await expect.poll(async () => (await memoryTakedownRequests().listForOps()).length).toBe(1);
    expect((await memoryTakedownRequests().listForOps())[0]).toMatchObject({ requesterName: "Pat Alpha", relationship: "staff", scope: "photo", target: "the van photo" });
    await page.close();
  });

  it("keeps every answer when there were too many requests", { timeout: 20_000 }, async () => {
    const page = await open(true);
    await page.fill("#td-target", "the van photo");
    await page.click("button.st-submit");
    await page.locator("p.st-banner").waitFor();
    expect(await answers(page)).toEqual({ ...typed, target: "the van photo" });
    await page.close();
  });
});
