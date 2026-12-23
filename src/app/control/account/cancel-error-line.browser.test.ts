import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CancelErrorLine } from "./cancel-error-line";
import { errorMessage } from "./view";

/**
 * Issue #897: Cancel sits far down Plan & domain, and the redirect after a
 * refused cancel keeps that scroll, so at 390 the error line landed above the
 * screen. Here the line appears above a page already scrolled to its button.
 *
 * `view.tsx` is server only, so what `errorMessage` returns is read here and
 * handed to the browser the way the server hands it over: the client component
 * by name, anything else as a plain element.
 */
const ORIGIN = "https://app.test/account";
const SRC = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");

let js = "";
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createElement, useState } from "react";
        import { createRoot } from "react-dom/client";
        import { CancelErrorLine } from "@/app/control/account/cancel-error-line";
        function Page() {
          const [line, setLine] = useState(null);
          window.refuse = setLine;
          return (
            <div>
              {line && createElement(line.client ? CancelErrorLine : "p", line.props)}
              <div style={{ height: 1400 }} />
              <button type="button">Cancel subscription</button>
              <div style={{ height: 100 }} />
            </div>
          );
        }
        createRoot(document.getElementById("root")).render(<Page />);`,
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

describe.skipIf(!existsSync(chromium.executablePath()))("a refused cancel's line at 390", () => {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
  }, 30_000);

  it.each(["nothing_to_cancel", "cannot_cancel", "cancel_failed", "cancel_pending_charges", "cancel_already", "cancel_unknown"])(
    "%s is on screen and focused",
    { timeout: 20_000 },
    async (code) => {
      const element = errorMessage(code)!;
      const line = { client: element.type === CancelErrorLine, props: element.props };
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      await page.route("**/*", (route) => (route.request().url() === ORIGIN ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort()));
      await page.goto(ORIGIN);
      await page.addScriptTag({ content: js });
      await page.getByRole("button").scrollIntoViewIfNeeded();
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(500);
      await page.evaluate((l) => (window as unknown as { refuse: (line: unknown) => void }).refuse(l), line);
      await page.getByRole("alert").waitFor({ state: "attached" });
      await page.waitForTimeout(100);
      const shown = await page.getByRole("alert").evaluate((el) => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, focused: el === document.activeElement };
      });
      expect(shown.top).toBeGreaterThanOrEqual(0);
      expect(shown.bottom).toBeLessThanOrEqual(844);
      expect(shown.focused).toBe(true);
      await page.close();
    },
  );
});
