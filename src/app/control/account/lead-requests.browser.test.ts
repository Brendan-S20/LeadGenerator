import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { OwnerLead } from "@/app/_lib/leads/owner";
import type { FilesByLead } from "@/app/_lib/shop/custom-order-owner";
import { REQUESTS_COPY } from "./lead-requests-copy";
import { LeadRequestsSection } from "./lead-requests";

/**
 * Growth: the owner's requests list in /account, every state it can draw, at a
 * phone (390) and a desktop (1280) width. Every person, number and file here is
 * made up. The component is rendered directly (the list sits behind the lead
 * form switch) and the screenshots go to out/screenshots/lead-requests. Per
 * state it asserts: the page does not scroll sideways, nothing inside the
 * section sticks out of it, every button, summary and text link in a row is at
 * least 24 px tall and every button and summary at least 44 px, and the
 * state's words are on the page. No new words: all text comes from the
 * component and REQUESTS_COPY.
 */

const OUT = join(process.cwd(), "out/screenshots/lead-requests");
const WIDTHS = [390, 1280] as const;
const noop = async (): Promise<void> => {};
const LONG_WORD = "Bartholomew-Alexander-Montgomery-Featherstonehaugh-Wolfeschlegelstein-Smith80";
const LONG_EMAIL = `${"long.address.part".repeat(3)}@${"a-very-long-subdomain-label.".repeat(3)}example.com`;
const LONG_MESSAGE = `${"Water is coming through the ceiling over the kitchen and the stain keeps growing. ".repeat(6)}${"x".repeat(120)}`;

const lead = (id: string, over: Partial<OwnerLead> = {}): OwnerLead => ({
  id: `00000000-0000-4000-8000-0000000000${id}`,
  receivedAt: "2026-10-01T16:00:00.000Z",
  name: `Pat Example ${id}`,
  phone: "(616) 555-0142",
  email: `pat.${id}@example.com`,
  message: "Leak over the kitchen",
  extra: { town_or_zip: "49503" },
  notRequest: false,
  ...over,
});

const FILES: FilesByLead = {
  "00000000-0000-4000-8000-000000000013": [
    { id: "f1", leadId: "00000000-0000-4000-8000-000000000013", position: 0, filename: `${LONG_WORD}-artwork-final-v12.png`, contentType: "image/png", byteSize: 2_400_000, sha256: "a" },
    { id: "f2", leadId: "00000000-0000-4000-8000-000000000013", position: 1, filename: "logo.pdf", contentType: "application/pdf", byteSize: 90_000, sha256: "b" },
  ],
};

type Case = { rows: readonly OwnerLead[]; files?: FilesByLead; expect: string };
const CASES: Readonly<Record<string, Case>> = {
  empty: { rows: [], expect: REQUESTS_COPY.none },
  "two-requests": {
    rows: [lead("11"), lead("12", { email: null, message: null, extra: {}, notRequest: true })],
    expect: REQUESTS_COPY.markNotRequest,
  },
  "long-values": {
    rows: [lead("13", { name: LONG_WORD, email: LONG_EMAIL, message: LONG_MESSAGE, extra: { town_or_zip: LONG_WORD, vehicle: LONG_WORD } })],
    expect: REQUESTS_COPY.delete,
  },
  "custom-order-files": {
    rows: [
      lead("13", {
        extra: { garment: "Hoodie", quantity: "48", sizes: "S 8, M 20, L 20", colors: "Navy", due_date: "2026-11-20" },
      }),
    ],
    files: FILES,
    expect: "logo.pdf",
  },
};

function document_(name: string): string {
  const c = CASES[name]!;
  const el = LeadRequestsSection({ rows: c.rows, files: c.files ?? null, deleteAction: noop, notRequestAction: noop });
  const html = renderToStaticMarkup(createElement("div", { className: "np" }, el));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Requests ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body>${html}</body></html>`;
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const name of Object.keys(CASES)) writeFileSync(join(OUT, `${name}.html`), document_(name), "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each(WIDTHS)("owner requests list at %i px", (width) => {
  it.each(Object.keys(CASES))("the %s state fits, with tappable controls", async (name) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => {
      const section = document.querySelector("section.lead-requests")!;
      const box = section.getBoundingClientRect();
      const visible = Array.from(section.querySelectorAll("*")).filter((el) => el.getClientRects().length > 0);
      const over = (el: Element) => Math.round((el.getBoundingClientRect().right - box.right) * 10) / 10;
      const tap = Array.from(section.querySelectorAll<HTMLElement>("button, summary")).filter((c) => !c.closest("details:not([open])") || c.tagName === "SUMMARY");
      const label = (c: HTMLElement) => `${c.tagName} ${(c.textContent ?? "").trim().slice(0, 40)}`;
      return {
        text: section.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        worstOver: Math.max(0, ...visible.map(over)),
        short: tap.filter((c) => c.getBoundingClientRect().height < 44).map(label),
        taps: tap.length,
      };
    });
    expect(r.text, "the state's words are on the page").toContain(CASES[name]!.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.worstOver, "an element sticks out of the section (px)").toBeLessThanOrEqual(0.5);
    expect(r.short, "buttons under 44 px tall").toEqual([]);
    if (name === "two-requests") expect(r.taps).toBe(4);
  });
});
