import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OwnerDomainView } from "@/app/_lib/domains/display";
import { PRODUCT_SURFACE_CSS } from "../_components/product-surface";
import { DOMAIN_CSS, DomainSection } from "./domain";

/** Issue #911: on a connected domain, the status badge and the "Last checked" line must not touch their neighbors. */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

const view: OwnerDomainView = {
  kind: "connected",
  row: {
    slug: "alpha-roofing",
    domain: "alpharoofing.com",
    status: "misconfigured",
    records: [{ type: "A", name: "@", value: "76.76.21.21" }],
    lastCheckedAt: "2026-10-17T21:00:00.000Z",
    verifiedAt: null,
    createdAt: "2026-10-17T20:00:00.000Z",
    ssl: "pending",
  },
  serving: false,
};
const noop = async () => undefined;

describe("Domain card spacing", () => {
  it.each([390, 1440])("leaves room under the badge and above 'Last checked' at %ipx", async (width) => {
    const page = await browser.newPage({ viewport: { width, height: 900 } });
    const body = renderToStaticMarkup(createElement(DomainSection, { view, connectAction: noop, checkAction: noop, removeAction: noop }));
    await page.setContent(`<!doctype html><style>${PRODUCT_SURFACE_CSS}${DOMAIN_CSS}</style><body class="np">${body}</body>`);
    const gaps = await page.evaluate(() => {
      const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
      return {
        underBadge: box(".domain-head + p").top - box(".domain-status").bottom,
        aboveLastChecked: box(".domain-actions + p").top - Math.max(...[...document.querySelectorAll(".domain-actions button")].map((b) => b.getBoundingClientRect().bottom)),
      };
    });
    expect(gaps.underBadge).toBeGreaterThanOrEqual(8);
    expect(gaps.aboveLastChecked).toBeGreaterThanOrEqual(8);
    await page.close();
  }, 60_000);
});
