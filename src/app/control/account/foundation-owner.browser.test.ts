import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { FACTS_CONFIRM_BUTTON } from "@/app/_lib/accounts/fact-confirm-copy";
import { PUBLISH_BUTTON, REVIEW_HEADING } from "@/app/_lib/publish/copy";
import type { OwnerPublishView } from "@/app/_lib/publish/review";
import { SITE_CHROME_CSS } from "../_components/site-chrome";
import { START_CSS } from "../start/start-css";
import { START_SENT_HEADING } from "../start/copy";
import { StartSent } from "../start/start-form-view";
import { FACTS_CSS, FactsStep } from "./facts-step";
import { PublishSection, PUBLISH_CSS } from "./publish";
import { STATUS_PANEL_CSS, StatusPanelSection } from "./status-panel-view";
import { statusPanel, type StatusPanelInput } from "./status-panel";

/**
 * The owner path a Foundation buyer walks, in Chromium, from fixtures with no
 * network (every request but the page itself is aborted and recorded):
 *   1. /start?plan=foundation: fill the form, send it once, land on the confirmation.
 *   2. /account, paid and not yet public: the facts panel and the publish review
 *      show, and the publish button can be reached with the keyboard alone.
 *   3. /account after publishing: the panel says where the site is public.
 * Each runs at 390 and 1440. Each asserts the page does not scroll sideways and
 * that nothing sits on top of a primary button. Test only: no product code runs
 * but the components' own render.
 *
 * Note for readers: /start reads no `plan` query (it is a static page,
 * start/page.tsx), so `?plan=foundation` changes nothing there. The test keeps
 * the parameter on the address so a future reader of it is covered.
 */
const ORIGIN = "https://app.test";
const SRC = fileURLToPath(new URL("../../../", import.meta.url)).replace(/\/$/, "");
const WIDTHS = [390, 1440] as const;
const PUBLIC_HOST = "acme-plumbing.customerready.app";
const noop = async (): Promise<void> => {};

const FORM_PAGE = () =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Start</title><style>${PRODUCT_SURFACE_CSS}</style><style>${SITE_CHROME_CSS}</style><style>${START_CSS}</style></head><body><main class="st" id="main"><div class="np-container"><div id="root"></div></div></main></body></html>`;

const SENT_PAGE = () =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sent</title><style>${PRODUCT_SURFACE_CSS}</style><style>${SITE_CHROME_CSS}</style><style>${START_CSS}</style></head><body><main class="st" id="main"><div class="np-container">${renderToStaticMarkup(createElement(StartSent))}</div></main></body></html>`;

function accountPage(inner: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Account</title><style>${PRODUCT_SURFACE_CSS}</style><style>${STATUS_PANEL_CSS}</style><style>${FACTS_CSS}</style><style>${PUBLISH_CSS}</style></head><body><main class="np np-container" id="main">${inner}</main></body></html>`;
}

const PANEL_BASE = {
  subscription: { state: "active", tier: "foundation", live: true, publishedAt: null },
  displayState: "active",
  stateLine: null,
  facts: "needs_confirmation",
  saleHeld: false,
  checkoutLive: true,
  domain: { kind: "none" },
  quoteFormLive: false,
  change: null,
  paymentConfirming: false,
} as unknown as StatusPanelInput;

const ROWS = [
  { key: "name", label: "Business name", lines: ["Acme Plumbing"] },
  { key: "phone", label: "Phone", lines: ["(313) 555-0142"] },
  { key: "services", label: "Services", lines: ["Drain cleaning", "Water heaters", "Leak repair"] },
  { key: "area", label: "Service area", lines: ["Ann Arbor, MI and nearby towns"] },
];

const REVIEW_VIEW: OwnerPublishView = {
  kind: "review",
  pages: [
    { path: "/", title: "Home", href: "https://app.test/preview/home" },
    { path: "/services", title: "Services", href: "https://app.test/preview/services" },
    { path: "/contact", title: "Contact", href: "https://app.test/preview/contact" },
  ],
  confirmedAt: null,
  hold: false,
};

const unpublished = () =>
  renderToStaticMarkup(
    createElement(
      "div",
      null,
      createElement(StatusPanelSection, { panel: statusPanel(PANEL_BASE) }),
      createElement(FactsStep, { gate: { kind: "needs_confirmation", factsVersion: "v1", rows: ROWS } as never, confirmAction: noop, reportAction: noop, timeZone: "America/Detroit" }),
      createElement(PublishSection, { view: REVIEW_VIEW, action: noop, message: null, timeZone: "America/Detroit" }),
    ),
  );

const published = () =>
  renderToStaticMarkup(
    createElement(
      "div",
      null,
      createElement(StatusPanelSection, {
        panel: statusPanel({ ...PANEL_BASE, facts: "confirmed", subscription: { state: "active", tier: "foundation", live: true, publishedAt: "2026-12-21T15:00:00.000Z" }, publicHost: PUBLIC_HOST } as unknown as StatusPanelInput),
      }),
      createElement(FactsStep, { gate: { kind: "confirmed", factsVersion: "v1", confirmedAt: "2026-12-21T14:00:00.000Z", rows: ROWS } as never, confirmAction: noop, reportAction: noop, notice: "published", now: new Date("2026-12-21T16:00:00Z"), timeZone: "America/Detroit" }),
      createElement(PublishSection, { view: { kind: "live", publishedAt: "2026-12-21T15:00:00.000Z" }, action: noop, message: null }),
    ),
  );

let startJs = "";
let browser: Browser;
beforeAll(async () => {
  const out = await build({
    stdin: {
      contents: `
        import { createRoot } from "react-dom/client";
        import { StartForm } from "@/app/control/start/start-form";
        const send = async (_prev, form) => {
          // Kept in localStorage so the count survives the move to the confirmation page.
          localStorage.setItem("posts", String(Number(localStorage.getItem("posts") ?? "0") + 1));
          localStorage.setItem("body", JSON.stringify(Object.fromEntries(Array.from(form.entries()).filter(([, v]) => typeof v === "string"))));
          await new Promise((resolve) => setTimeout(resolve, 500));
          window.location.assign("/start?sent=1");
          return { status: "idle" };
        };
        createRoot(document.getElementById("root")).render(<StartForm action={send} links={{ terms: true, privacy: true }} />);`,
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
  startJs = out.outputFiles[0]?.text ?? "";
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 120_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);

/** A page that answers only the fixture HTML; everything else is refused and listed. */
async function open(width: number, pages: Record<string, string>) {
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  const blocked: string[] = [];
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    const body = u.origin === ORIGIN ? pages[u.pathname + u.search] : undefined;
    if (body !== undefined) return route.fulfill({ contentType: "text/html", body });
    blocked.push(route.request().url());
    return route.abort();
  });
  return { page, blocked, close: () => context.close() };
}

const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

/** True when the element at the middle of the button, after scrolling it into view, is the button or inside it. */
async function uncovered(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector<HTMLElement>(sel);
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return false;
    const pts = [
      [r.left + r.width / 2, r.top + r.height / 2],
      [r.left + 4, r.top + 4],
      [r.right - 4, r.bottom - 4],
    ] as const;
    return pts.every(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      return hit !== null && (hit === el || el.contains(hit));
    });
  }, selector);
}

async function expectNoSideScroll(page: Page) {
  expect(await overflow(page), "page scrolls sideways (px)").toBeLessThanOrEqual(0);
}

describe.each(WIDTHS)("Foundation owner path at %i px", (width) => {
  it("/start?plan=foundation: fill, send once (double tap), land on the confirmation", { timeout: 60_000 }, async () => {
    const o = await open(width, { "/start?plan=foundation": FORM_PAGE(), "/start?sent=1": SENT_PAGE() });
    const { page } = o;
    await page.goto(`${ORIGIN}/start?plan=foundation`);
    await page.addScriptTag({ content: startJs });
    await page.locator("form.st-form").waitFor();
    await expectNoSideScroll(page);

    await page.fill("#st-businessName", "Acme Plumbing");
    await page.selectOption("#st-trade", { index: 1 });
    await page.fill("#st-ownerName", "Pat Example");
    await page.fill("#st-email", "pat@example.com");
    await page.fill("#st-phone", "3135550142");
    await page.fill("#st-city", "Ann Arbor");
    await page.selectOption("#st-state", { index: 1 });
    await page.fill("#st-services", "Drain cleaning\nWater heaters");
    await page.locator('input[name="emergency"][value="yes"]').check();
    await page.locator('input[name="consent"]').check();

    expect(await uncovered(page, "button.st-submit"), "something covers the send button").toBe(true);
    await expectNoSideScroll(page);

    await page.locator("button.st-submit").dblclick();
    await page.waitForURL(`${ORIGIN}/start?sent=1`);
    await page.getByRole("heading", { name: START_SENT_HEADING }).waitFor();
    await expectNoSideScroll(page);
    const links = await page.locator("a.np-btn").count();
    expect(links).toBeGreaterThan(0);
    expect(await uncovered(page, "a.np-btn")).toBe(true);
    expect(await page.evaluate(() => localStorage.getItem("posts")), "the form was posted more than once").toBe("1");
    const body = JSON.parse((await page.evaluate(() => localStorage.getItem("body"))) ?? "{}") as Record<string, string>;
    expect(body.businessName).toBe("Acme Plumbing");
    expect(body.email).toBe("pat@example.com");
    expect(o.blocked).toEqual([]);
    await o.close();
  });

  it("/account, paid and not public: the facts and publish review show, and the publish button is one keyboard path away", { timeout: 60_000 }, async () => {
    const o = await open(width, { "/account": accountPage(unpublished()) });
    const { page } = o;
    await page.goto(`${ORIGIN}/account`);
    const text = await page.locator("body").innerText();
    expect(text).toContain("Your site");
    expect(text).toContain("Private link only");
    expect(text).toContain("Acme Plumbing");
    expect(text).toContain(REVIEW_HEADING);
    await page.getByRole("button", { name: FACTS_CONFIRM_BUTTON }).waitFor();
    await page.getByRole("button", { name: PUBLISH_BUTTON }).waitFor();
    await expectNoSideScroll(page);
    expect(await uncovered(page, ".facts-confirm button[type=submit]"), "something covers the confirm button").toBe(true);
    expect(await uncovered(page, ".publish-form button[type=submit]"), "something covers the publish button").toBe(true);

    // Keyboard only: Tab from the top until the publish button has focus.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    let reached = false;
    const stops: string[] = [];
    for (let i = 0; i < 60 && !reached; i++) {
      await page.keyboard.press("Tab");
      const here = await page.evaluate(() => {
        const a = document.activeElement as HTMLElement | null;
        return { tag: a?.tagName ?? "", text: (a?.textContent ?? "").trim().slice(0, 40), inPublish: !!a?.closest(".publish-form") && a?.tagName === "BUTTON" };
      });
      stops.push(`${here.tag}:${here.text}`);
      reached = here.inPublish;
    }
    expect(reached, `Tab never reached the publish button; stops: ${stops.join(" | ")}`).toBe(true);
    // The focused button is on screen, not under anything, and Enter on it is a real submit target.
    expect(await page.evaluate(() => { const r = document.activeElement!.getBoundingClientRect(); return r.top >= 0 && r.bottom <= window.innerHeight; })).toBe(true);
    expect(await page.evaluate(() => (document.activeElement as HTMLButtonElement).type)).toBe("submit");
    expect(await page.evaluate(() => (document.activeElement as HTMLButtonElement).disabled)).toBe(false);
    expect(o.blocked).toEqual([]);
    await o.close();
  });

  it("/account after publishing: the panel names the public address and nothing offers to publish again", { timeout: 60_000 }, async () => {
    const o = await open(width, { "/account": accountPage(published()) });
    const { page } = o;
    await page.goto(`${ORIGIN}/account`);
    const site = page.locator('[data-row="site"]');
    expect(await site.innerText()).toContain(`Public at ${PUBLIC_HOST}`);
    expect(await page.getByRole("button", { name: PUBLISH_BUTTON }).count()).toBe(0);
    await expectNoSideScroll(page);
    expect(await uncovered(page, '[data-row="site"] dd')).toBe(true);
    expect(o.blocked).toEqual([]);
    await o.close();
  });
});
