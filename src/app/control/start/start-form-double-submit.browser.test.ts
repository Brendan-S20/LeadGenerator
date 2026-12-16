import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * A second tap on "Send my request", or a second Enter in a field, while the
 * first post is still on its way must not post the form again. React queues a
 * second submit behind the first, so without a guard each one stored a request
 * and sent ops an alert. Once the answer is back the form sends again, so a
 * corrected form can go.
 */
const ORIGIN = "https://app.test/start";
const SRC = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");

let js = "";
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { StartForm } from "@/app/control/start/start-form";
        window.posts = 0;
        const slow = async (state) => {
          window.posts += 1;
          await new Promise((resolve) => setTimeout(resolve, 600));
          return state;
        };
        createRoot(document.getElementById("root")).render(
          <StartForm action={slow} links={{ terms: true, privacy: true }} />,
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
}, 60_000);

const PAGE = '<!doctype html><main id="main"><div id="root"></div></main>';

describe.skipIf(!existsSync(chromium.executablePath()))("/start submit button", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 30_000);

  async function open() {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.request().url().split("#")[0] === ORIGIN ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort(),
    );
    await page.goto(ORIGIN);
    await page.addScriptTag({ content: js });
    await page.locator("form.st-form").waitFor();
    // The browser's own required-field check is not what this is about.
    await page.evaluate(() => {
      (document.querySelector("form.st-form") as HTMLFormElement).noValidate = true;
    });
    return page;
  }
  const posts = (page: import("playwright").Page) => page.evaluate(() => (window as unknown as { posts: number }).posts);

  it("posts once when the button is tapped twice before the answer comes back", { timeout: 20_000 }, async () => {
    const page = await open();
    const tap = () => page.evaluate(() => (document.querySelector("button.st-submit") as HTMLButtonElement).click());
    await tap();
    await page.waitForTimeout(100);
    await tap();
    await page.waitForTimeout(1500);
    expect(await posts(page)).toBe(1);
    // Once the answer is back the button works again, so a corrected form can be sent.
    await tap();
    await page.waitForTimeout(1000);
    expect(await posts(page)).toBe(2);
    await page.close();
  });

  it("posts once when Enter is pressed twice in a field before the answer comes back", { timeout: 20_000 }, async () => {
    const page = await open();
    await page.focus("#st-businessName");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1500);
    expect(await posts(page)).toBe(1);
    await page.keyboard.press("Enter");
    await page.waitForTimeout(1000);
    expect(await posts(page)).toBe(2);
    await page.close();
  });

  it("keeps keyboard focus on the button while it waits", { timeout: 20_000 }, async () => {
    const page = await open();
    await page.focus("button.st-submit");
    await page.keyboard.press("Enter");
    await page.waitForTimeout(100);
    expect(await page.evaluate(() => document.activeElement?.className)).toContain("st-submit");
    expect(await page.getAttribute("button.st-submit", "aria-disabled")).toBe("true");
    await page.waitForTimeout(1200);
    expect(await page.getAttribute("button.st-submit", "aria-disabled")).toBeNull();
    await page.close();
  });
});
