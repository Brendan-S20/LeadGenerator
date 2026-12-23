import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { chromium, firefox, webkit, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * A hash link on /start must leave a history entry that carries the router's
 * state, or Back onto it after sending the form leaves "received" on screen.
 */
const ORIGIN = "https://app.test/start";
const SRC = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
// Stands in for what Next writes on the entry it renders.
const ROUTER_STATE = { __NA: true, tree: "start" };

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
}, 60_000);

const PAGE =
  '<!doctype html><a id="skip" href="#main">Skip</a><a id="field" href="#st-phone">Phone</a><main id="main"><div id="root"></div></main>';
const at = (page: import("playwright").Page) => page.evaluate(() => [location.hash, history.state]);

// Every engine that is installed runs; Firefox is the one that needs the click check.
for (const [name, type] of [["chromium", chromium], ["webkit", webkit], ["firefox", firefox]] as const) {
  describe.skipIf(!existsSync(type.executablePath()))(name, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await type.launch();
    }, 60_000);
    afterAll(async () => {
      await browser?.close();
    }, 30_000);

    async function open({ tapAtOnce = false } = {}) {
      const page = await browser.newPage();
      await page.addInitScript(() => {
        const add = window.addEventListener.bind(window) as (...args: unknown[]) => void;
        window.addEventListener = (...args: unknown[]) => {
          add(...args);
          if (args[0] === "hashchange") document.documentElement.dataset.listening = "yes";
        };
      });
      await page.route("**/*", (route) =>
        route.request().url().split("#")[0] === ORIGIN ? route.fulfill({ contentType: "text/html", body: PAGE }) : route.abort(),
      );
      await page.goto(ORIGIN);
      await page.evaluate((state) => history.replaceState(state, ""), ROUTER_STATE);
      if (tapAtOnce) {
        // Taps as soon as the form is on the page, before any later task can run.
        await page.evaluate(() => {
          const seen = new MutationObserver(() => {
            if (!document.querySelector("form.st-form")) return;
            seen.disconnect();
            document.querySelector<HTMLElement>("#skip")!.click();
          });
          seen.observe(document.getElementById("root")!, { childList: true, subtree: true });
        });
      }
      await page.addScriptTag({ content: js });
      await page.locator("form.st-form").waitFor();
      // The form can be on the page before its history listener is (issue #936).
      await page.locator("html[data-listening]").waitFor({ state: "attached" });
      return page;
    }

    it("keeps the router state on the entry a hash link makes", { timeout: 20_000 }, async () => {
      const page = await open();
      for (const [link, hash] of [["#skip", "#main"], ["#field", "#st-phone"]] as const) {
        await page.click(link);
        await expect.poll(() => at(page)).toEqual([hash, ROUTER_STATE]);
      }
      await page.evaluate(() => history.back());
      await expect.poll(() => at(page)).toEqual(["#main", ROUTER_STATE]);
    });

    it("keeps it when the link is used the moment the form appears (issue #936)", { timeout: 20_000 }, async () => {
      const page = await open({ tapAtOnce: true });
      await expect.poll(() => at(page)).toEqual(["#main", ROUTER_STATE]);
    });

    it("keeps it when the same link is used twice, by tap or by Enter", { timeout: 20_000 }, async () => {
      for (const [link, hash] of [["#skip", "#main"], ["#field", "#st-phone"]] as const) {
        for (const use of ["click", "enter"] as const) {
          const page = await open();
          for (let i = 0; i < 2; i += 1) {
            if (use === "click") await page.click(link);
            else {
              await page.focus(link);
              await page.keyboard.press("Enter");
            }
            await expect.poll(() => at(page), { message: `${link} ${use} #${i + 1}` }).toEqual([hash, ROUTER_STATE]);
          }
          // Back from a later entry onto the first link's entry still carries the state.
          await page.click(link === "#skip" ? "#field" : "#skip");
          await page.evaluate(() => history.back());
          await expect.poll(() => at(page), { message: `${link} ${use} back` }).toEqual([hash, ROUTER_STATE]);
          await page.close();
        }
      }
    });
  });
}
