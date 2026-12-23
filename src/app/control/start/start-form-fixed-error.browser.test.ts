import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

/**
 * Issue #839: after a refused post, fixing one field clears that field's error
 * text, aria-invalid and summary line, and only that field's. A second refusal
 * with the same field bad again marks it again (React state, not DOM edits).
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
        const refuse = async () => window.__refusal ?? ({
          status: "invalid",
          values: {},
          errors: {
            businessName: "Enter your business name.",
            email: "Enter an email address.",
            emergency: "Choose yes or no.",
          },
        });
        createRoot(document.getElementById("root")).render(
          <StartForm action={refuse} links={{ terms: true, privacy: true }} />,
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

describe.skipIf(!existsSync(chromium.executablePath()))("/start clears a fixed field's error", () => {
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
    await page.evaluate(() => {
      (document.querySelector("form.st-form") as HTMLFormElement).noValidate = true;
    });
    return page;
  }
  const send = async (page: Page) => {
    await page.evaluate(() => (document.querySelector("button.st-submit") as HTMLButtonElement).click());
    await page.locator("#st-summary").waitFor();
  };
  const invalid = (page: Page, id: string) => page.getAttribute(`#${id}`, "aria-invalid");

  it("clears only the fixed field, then marks it again on the next refusal", { timeout: 30_000 }, async () => {
    const page = await open();
    await send(page);
    expect(await page.locator("#st-summary li").count()).toBe(3);
    expect(await invalid(page, "st-businessName")).toBe("true");
    expect(await invalid(page, "st-email")).toBe("true");
    expect(await page.getAttribute("fieldset.st-radios", "aria-invalid")).toBe("true");

    await page.fill("#st-businessName", "Acme Plumbing");
    await page.locator("#st-businessName-error").waitFor({ state: "detached" });
    expect(await invalid(page, "st-businessName")).toBeNull();
    expect(await page.getAttribute("#st-businessName", "aria-describedby")).not.toContain("error");
    expect(await page.locator("#st-summary li").count()).toBe(2);
    expect(await page.locator("#st-summary").innerText()).not.toContain("business name");
    expect(await invalid(page, "st-email")).toBe("true");
    expect(await page.locator("#st-email-error").count()).toBe(1);

    // Picking an emergency answer clears the group.
    await page.check('input[name="emergency"][value="yes"]');
    await page.locator("#st-emergency-error").waitFor({ state: "detached" });
    expect(await page.getAttribute("fieldset.st-radios", "aria-invalid")).toBeNull();
    expect(await page.locator("#st-summary li").count()).toBe(1);

    // The same field is refused again: it is marked again.
    await send(page);
    expect(await page.locator("#st-summary li").count()).toBe(3);
    expect(await invalid(page, "st-businessName")).toBe("true");
    expect(await page.locator("#st-businessName-error").count()).toBe(1);
    expect(await page.getAttribute("fieldset.st-radios", "aria-invalid")).toBe("true");
    await page.close();
  });

  it("clears the Other description's error when a listed trade is picked instead", { timeout: 30_000 }, async () => {
    const page = await open();
    await page.evaluate(() => {
      (window as unknown as { __refusal: unknown }).__refusal = {
        status: "invalid",
        values: { trade: "other" },
        errors: { tradeDescription: "Tell us what your business does.", phone: "Enter a 10 digit phone number." },
      };
    });
    await page.selectOption("#st-trade", "other");
    await send(page);
    expect(await page.locator("#st-summary li").count()).toBe(2);

    await page.selectOption("#st-trade", "plumbing");
    await page.locator("#st-tradeDescription-error").waitFor({ state: "detached", timeout: 5_000 });
    expect(await page.locator('#st-summary a[href="#st-tradeDescription"]').count()).toBe(0);
    expect(await page.locator('#st-summary a[href="#st-phone"]').count()).toBe(1);

    // Back to Other: the box is on screen again, still blank, so its error is too.
    await page.selectOption("#st-trade", "other");
    await page.locator("#st-tradeDescription-error").waitFor({ timeout: 5_000 });
    expect(await invalid(page, "st-tradeDescription")).toBe("true");
    expect(await page.locator("#st-summary li").count()).toBe(2);
    await page.close();
  });

  it("drops a license error when the new state does not ask for one, and shows it again on going back", { timeout: 30_000 }, async () => {
    const page = await open();
    await page.evaluate(() => {
      (window as unknown as { __refusal: unknown }).__refusal = {
        status: "invalid",
        values: { trade: "roofing", state: "MI" },
        errors: { phone: "Enter a 10 digit phone number.", license: "License.", street: "Street." },
      };
    });
    await send(page);
    const left = () => page.locator("#st-summary a").evaluateAll((links) => links.map((a) => a.getAttribute("href")));
    expect(await left()).toEqual(["#st-phone", "#st-license", "#st-street"]);

    await page.selectOption("#st-state", "OH");
    await page.locator("#st-license-error").waitFor({ state: "detached", timeout: 5_000 });
    expect(await left()).toEqual(["#st-phone"]);
    expect(await invalid(page, "st-street")).toBeNull();

    await page.selectOption("#st-state", "MI");
    await page.locator("#st-license-error").waitFor({ timeout: 5_000 });
    expect(await left()).toEqual(["#st-phone", "#st-license", "#st-street"]);
    await page.close();
  });
});
