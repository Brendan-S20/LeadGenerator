import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { THEME_IDS } from "@/lib/design/themes";
import { generateSite } from "@/lib/pipeline/run";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { renderSite } from "./html";

/** A large price range must stay inside its price table, two columns or one. */

const SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";

let browser: Browser;

beforeAll(async () => {
  const path = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("price ranges", () => {
  it("stay inside the price table at every width and theme", async () => {
    const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "cobbanridge-roofing");
    setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const site = await generateSite(facts, { surface: "preview" });
    const spilled: string[] = [];
    let seen = 0;
    for (const width of [320, 390, 768, 820, 1024]) {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();
      for (const theme of THEME_IDS) {
        for (const p of site.pages) {
          const html = renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: p.path, siteUrl: "https://x.customerready.app", previewBanner: true });
          if (!html.includes('class="p-range"')) continue;
          for (const spaced of [false, true]) {
            await page.setContent(html);
            if (spaced) await page.addStyleTag({ content: SPACING });
            const cells = await page.evaluate(() =>
              [...document.querySelectorAll("td.p-range")].map((td) => {
                const range = document.createRange();
                range.selectNodeContents(td);
                const right = Math.max(...[...range.getClientRects()].map((r) => r.right));
                return { text: td.textContent ?? "", over: right - td.closest("table")!.getBoundingClientRect().right };
              }),
            );
            seen += cells.length;
            for (const c of cells) if (c.over > 1) spilled.push(`${theme} ${p.path} ${width}${spaced ? " spaced" : ""} ${c.text}: ${Math.round(c.over)}px`);
          }
        }
      }
      await context.close();
    }
    expect(seen).toBeGreaterThan(0);
    expect(spilled).toEqual([]);
  }, 180_000);
});

/**
 * A price row keeps a gap between what is priced and the range, and "What moves
 * the number" keeps a readable column, at every width and theme.
 */
describe("price rows and price drivers", () => {
  it("keep the label clear of the range and the drivers readable", async () => {
    const tight: string[] = [];
    let rows = 0;
    let items = 0;
    for (const slug of ["cobbanridge-roofing", "tessaloma-plumbing"]) {
      const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", slug);
      setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
      const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
      const site = await generateSite(facts, { surface: "preview" });
      for (const width of [390, 820, 1024, 1440]) {
        const context = await browser.newContext({ viewport: { width, height: 900 } });
        const page = await context.newPage();
        for (const theme of THEME_IDS) {
          for (const p of site.pages) {
            const html = renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: p.path, siteUrl: "https://x.customerready.app", previewBanner: true });
            if (!html.includes('class="p-range"')) continue;
            await page.setContent(html);
            const found = await page.evaluate(() => {
              const textBox = (el: Element) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return [...range.getClientRects()];
              };
              const gaps: number[] = [];
              for (const tr of document.querySelectorAll(".prices tr")) {
                const label = [...tr.querySelectorAll("th > span")].flatMap(textBox);
                const price = textBox(tr.querySelector("td.p-range")!);
                for (const a of label) {
                  for (const b of price) {
                    if (a.top < b.bottom && b.top < a.bottom) gaps.push(b.left - a.right);
                  }
                }
              }
              const drivers = [...document.querySelectorAll(".drivers li")].map((li) => li.getBoundingClientRect().width);
              return { gaps, drivers };
            });
            rows += found.gaps.length;
            items += found.drivers.length;
            const where = `${slug} ${theme} ${p.path} ${width}`;
            const gap = Math.min(...found.gaps);
            if (gap < 12) tight.push(`${where}: label ${Math.round(gap)}px from the range`);
            const column = Math.min(...found.drivers);
            if (column < 180) tight.push(`${where}: driver column ${Math.round(column)}px`);
          }
        }
        await context.close();
      }
    }
    expect(rows).toBeGreaterThan(0);
    expect(items).toBeGreaterThan(0);
    expect(tight).toEqual([]);
  }, 180_000);
});
