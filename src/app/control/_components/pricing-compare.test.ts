import { existsSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PricingCompare } from "./pricing-compare";

/**
 * Issue #328. The site header is sticky and 65px tall. The compare plan names
 * have to stay under it while a visitor reads the lower rows, without sitting
 * 65px down inside the table before any scrolling.
 *
 * .pc-scroll is a horizontal scroll box between 641px and 699px, where the
 * 640px table is wider than the column. A sticky thead measures from that box,
 * so those widths keep top:0 and the names scroll away with the page. Everywhere
 * the table fits, the box stops scrolling and the names pin at 65px.
 */

const PIN = [390, 640, 700, 800, 1280] as const;
const SCROLL = [641, 680] as const;

let browser: Browser;
let html = "";

beforeAll(async () => {
  html = pageHtml(renderToStaticMarkup(createElement(PricingCompare)));
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe("the compare header pins under the site header", () => {
  it("keeps the three prices", () => {
    expect(html).toContain("$149/mo");
    expect(html).toContain("$299/mo");
    expect(html).toContain("$549/mo");
  });

  for (const width of PIN) {
    it(`at ${width}px the plan name starts in place, then pins under the 65px header, and the page does not grow sideways`, async () => {
      const page = await open(width);
      const rest = await measure(page);
      expect(rest.headerH, JSON.stringify(rest)).toBe(65);
      expect(rest.thTop - rest.scrollTop, JSON.stringify(rest)).toBeLessThan(8);
      expect(rest.rowTop, JSON.stringify(rest)).toBeGreaterThanOrEqual(rest.thBottom - 1);
      expect(rest.pageOverflow, JSON.stringify(rest)).toBeLessThanOrEqual(1);
      expect(rest.boxOverflow, JSON.stringify(rest)).toBeLessThanOrEqual(1);

      await scrollIntoTable(page);
      const stuck = await measure(page);
      expect(stuck.thTop, JSON.stringify(stuck)).toBeGreaterThanOrEqual(stuck.headerBottom - 1);
      expect(stuck.thTop, JSON.stringify(stuck)).toBeLessThanOrEqual(stuck.headerBottom + 1);
      expect(stuck.nameTop, JSON.stringify(stuck)).toBeGreaterThan(stuck.headerBottom);
      expect(stuck.nameText, JSON.stringify(stuck)).toBe("Foundation");
      await page.close();
    }, 60_000);
  }

  for (const width of SCROLL) {
    it(`at ${width}px the table scrolls inside its box, so the header stays at the top of that box`, async () => {
      const page = await open(width);
      const rest = await measure(page);
      expect(rest.thTop - rest.scrollTop, JSON.stringify(rest)).toBeLessThan(8);
      expect(rest.rowTop, JSON.stringify(rest)).toBeGreaterThanOrEqual(rest.thBottom - 1);
      expect(rest.pageOverflow, JSON.stringify(rest)).toBeLessThanOrEqual(1);
      expect(rest.boxOverflow, JSON.stringify(rest)).toBeGreaterThan(0);

      await scrollIntoTable(page);
      const stuck = await measure(page);
      expect(stuck.nameTop, JSON.stringify(stuck)).toBeLessThan(0);

      const column = await page.evaluate(() => {
        const scroll = document.querySelector(".pc-scroll") as HTMLElement;
        scroll.scrollLeft = 80;
        const box = scroll.getBoundingClientRect();
        const first = document.querySelector(".pc-table tbody .pc-first")!.getBoundingClientRect();
        return { delta: first.left - box.left, scrollLeft: scroll.scrollLeft };
      });
      expect(column.scrollLeft, JSON.stringify(column)).toBeGreaterThan(0);
      expect(Math.abs(column.delta), JSON.stringify(column)).toBeLessThanOrEqual(2);
      await page.close();
    }, 60_000);
  }

  for (const width of [320, 360, 375, 390, 414] as const) {
    it(`at ${width}px every plan name fits its column, not cut mid-word (#386)`, async () => {
      const page = await open(width);
      const names = await page.evaluate(() =>
        [...document.querySelectorAll(".pc-plan-name")].map((n) => ({
          text: n.textContent,
          scroll: n.scrollWidth,
          client: n.clientWidth,
        })),
      );
      expect(names.map((n) => n.text)).toEqual(["Foundation", "Growth", "Command"]);
      for (const n of names) expect(n.scroll, JSON.stringify(names)).toBeLessThanOrEqual(n.client);
      await page.close();
    }, 60_000);
  }

  for (const width of [320, 340, 360, 375, 390, 414] as const) {
    it(`at ${width}px every word in the plan cells fits its cell, so "business days" is not clipped (#396)`, async () => {
      const page = await open(width);
      const over = await page.evaluate(() => {
        const box = document.querySelector(".pc-scroll")!.getBoundingClientRect();
        const out: string[] = [];
        for (const v of document.querySelectorAll(".pc-table td .pc-value")) {
          const td = v.closest("td")!;
          const cs = getComputedStyle(td);
          const content = td.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          for (const word of (v.textContent ?? "").split(/\s+/)) {
            const s = document.createElement("span");
            s.textContent = word;
            s.style.cssText = "position:absolute;white-space:nowrap";
            v.appendChild(s);
            const w = s.getBoundingClientRect().width;
            s.remove();
            if (w > content + 0.5) out.push(`${word} ${w.toFixed(1)} > ${content.toFixed(1)}`);
          }
          const range = document.createRange();
          range.selectNodeContents(v);
          for (const r of range.getClientRects()) if (r.right > box.right - 1) out.push(`${v.textContent} right ${r.right.toFixed(1)} past ${box.right - 1}`);
        }
        return out;
      });
      expect(over).toEqual([]);
      await page.close();
    }, 60_000);
  }

  it("below 375px the plan cells give the values room: 36% label column, 4px side padding, 11px values (#396)", () => {
    const css = html.replace(/\s+/g, " ");
    const narrow = css.slice(css.indexOf("@media (max-width:374px)"));
    expect(narrow).toContain(".pc-table .pc-first{width:36%}");
    expect(narrow).toContain(".pc-table td{padding-left:4px;padding-right:4px}");
    expect(narrow).toContain(".pc-value{font-size:11px}");
  });

  it("clips the table to the rounded corner at 1280px", async () => {
    const page = await open(1280);
    await page.evaluate(() => {
      const scroll = document.querySelector(".pc-scroll") as HTMLElement;
      const top = scroll.getBoundingClientRect().top + window.scrollY;
      window.scrollTo(0, top - 100);
    });
    const corner = await page.evaluate(() => {
      const box = document.querySelector(".pc-scroll")!.getBoundingClientRect();
      const outside = document.elementFromPoint(box.x + 3, box.y + 3);
      const inside = document.elementFromPoint(box.x + 28, box.y + 28);
      return {
        outsideTable: !!outside?.closest(".pc-table"),
        insideTable: !!inside?.closest(".pc-table"),
      };
    });
    expect(corner.outsideTable, JSON.stringify(corner)).toBe(false);
    expect(corner.insideTable, JSON.stringify(corner)).toBe(true);
    await page.close();
  }, 60_000);
});

async function open(width: number): Promise<Page> {
  const page = await browser.newPage({ viewport: { width, height: 800 }, deviceScaleFactor: 1 });
  await page.setContent(html, { waitUntil: "load" });
  return page;
}

function scrollIntoTable(page: Page) {
  return page.evaluate(() => {
    const scroll = document.querySelector(".pc-scroll") as HTMLElement;
    const top = scroll.getBoundingClientRect().top + window.scrollY;
    window.scrollTo(0, top - 65 + 200);
  });
}

function measure(page: Page) {
  return page.evaluate(() => {
    const header = document.querySelector(".np-header")!.getBoundingClientRect();
    const scroll = document.querySelector(".pc-scroll") as HTMLElement;
    const box = scroll.getBoundingClientRect();
    const th = document.querySelector(".pc-table thead th.pc-plan")!.getBoundingClientRect();
    const name = document.querySelector(".pc-plan-name")!;
    const nameBox = name.getBoundingClientRect();
    const row = document.querySelector(".pc-table tbody tr:not(.pc-group)")!.getBoundingClientRect();
    return {
      headerH: header.height,
      headerBottom: header.bottom,
      thTop: th.top,
      thBottom: th.bottom,
      scrollTop: box.top,
      rowTop: row.top,
      nameTop: nameBox.top,
      nameText: name.textContent,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      boxOverflow: scroll.scrollWidth - scroll.clientWidth,
    };
  });
}

function pageHtml(markup: string): string {
  return `<!doctype html><html><head><style>
    :root{
      --np-line:#DCE2D8;--np-radius-l:20px;--np-surface:#ffffff;--np-ink:#142019;
      --np-ink-muted:#55625B;--np-accent:#12684C;--np-accent-tint:#E4EBE4;
      --np-surface-alt:#F1EEE4;--np-gap:24px;--np-band-s:40px;--np-wrap:1200px;
      --np-gutter:clamp(20px, 18.25px + 0.449vw, 24px);--np-radius-pill:999px;
    }
    body{margin:0;background:#ff00aa}
    .np *{box-sizing:border-box}
    .np-header{position:sticky;top:0;z-index:5;background:#ffffff;border-bottom:1px solid var(--np-line)}
    .np-header-row{max-width:var(--np-wrap);margin:0 auto;padding:10px var(--np-gutter);min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
    .np-container{max-width:var(--np-wrap);margin:0 auto;padding:0 var(--np-gutter)}
  </style></head><body><div class="np">
    <header class="np-header"><div class="np-header-row"><span>CustomerReady</span><span>Sign in</span></div></header>
    <div style="height:520px"></div>
    <div class="np-container">${markup}</div>
    <div style="height:900px"></div>
  </div></body></html>`;
}
