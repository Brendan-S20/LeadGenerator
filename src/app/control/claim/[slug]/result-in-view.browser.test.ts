import { existsSync } from "node:fs";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";

/**
 * Issue #895, in Chromium: after "Send My Link" the page renders at the top and
 * the answer sits far below. The component puts its block on screen, and does so
 * again on the next answer.
 */
const DIR = fileURLToPath(new URL(".", import.meta.url));

let js = "";
let browser: Browser;
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { ResultInView } from "./result-in-view";
        const root = createRoot(document.getElementById("root"));
        window.answer = (at) => root.render(<ResultInView target="send-link" at={at} />);
        window.answer(1);`,
      resolveDir: DIR,
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"development"' },
    logLevel: "silent",
  });
  js = out.outputFiles[0]?.text ?? "";
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
});

describe("issue #895: the claim form's answer is on screen", () => {
  it.each([390, 1440])("at %ipx, on the first answer and on the next", { timeout: 60_000 }, async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 844 } });
    await page.setContent('<div style="height:2600px"></div><div id="send-link">Check your email</div><div style="height:900px"></div><div id="root"></div>');
    const top = () => page.evaluate(() => Math.round(document.getElementById("send-link")!.getBoundingClientRect().top));
    await page.addScriptTag({ content: js });
    await expect.poll(top).toBe(0);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      (window as unknown as { answer: (at: number) => void }).answer(2);
    });
    await expect.poll(top).toBe(0);
    await page.close();
  });
});
