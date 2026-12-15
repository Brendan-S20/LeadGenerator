import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";

/**
 * A hash link on /start must leave a history entry that carries the router's
 * state, or Back onto it after sending the form leaves "received" on screen.
 */
const ORIGIN = "https://app.test/start";
const SRC = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
// Stands in for what Next writes on the entry it renders.
const ROUTER_STATE = { __NA: true, tree: "start" };

let browser: Browser;
let js = "";
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { StartForm } from "@/app/control/start/start-form";
        createRoot(document.getElementById("root")).render(
          <StartForm action={async (s) => s} links={{ terms: true, privacy: true }} />,
        );`,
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
  browser = await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
}, 30_000);

it("keeps the router state on the entry a hash link makes", { timeout: 20_000 }, async () => {
  const page = await browser.newPage();
  await page.route("**/*", (route) =>
    route.request().url().split("#")[0] === ORIGIN
      ? route.fulfill({
          contentType: "text/html",
          body: '<!doctype html><a id="skip" href="#main">Skip</a><a id="field" href="#st-phone">Phone</a><main id="main"><div id="root"></div></main>',
        })
      : route.abort(),
  );
  await page.goto(ORIGIN);
  await page.evaluate((state) => history.replaceState(state, ""), ROUTER_STATE);
  await page.addScriptTag({ content: js });
  await page.locator("form.st-form").waitFor();
  for (const [link, hash] of [["#skip", "#main"], ["#field", "#st-phone"]] as const) {
    await page.click(link);
    await expect.poll(() => page.evaluate(() => [location.hash, history.state])).toEqual([hash, ROUTER_STATE]);
  }
  await page.evaluate(() => history.back());
  await expect.poll(() => page.evaluate(() => [location.hash, history.state])).toEqual(["#main", ROUTER_STATE]);
});
