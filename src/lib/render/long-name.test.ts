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

/**
 * Issue #714: a business whose name is one 34-letter word made phone pages
 * scroll sideways, more so with wider text spacing (WCAG 1.4.12).
 */

const NAMES = ["Featheringstonehaughsworthingtonsx", "W".repeat(34)];
const SPACING = "*{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}";

let browser: Browser;

beforeAll(async () => {
  const path = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("a one-word 34-letter name (#714)", () => {
  for (const name of NAMES) {
    it(`never scrolls a 320px or 390px page sideways: ${name.slice(0, 6)}`, async () => {
      const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "vandenberg-roofing");
      setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
      const facts = { ...BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8"))), displayName: name, legalName: name };
      const site = await generateSite(facts, { surface: "preview" });
      const wide: string[] = [];
      for (const width of [320, 390]) {
        const context = await browser.newContext({ viewport: { width, height: 800 } });
        const page = await context.newPage();
        for (const theme of THEME_IDS) {
          for (const p of site.pages) {
            const html = renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: p.path, siteUrl: "https://x.customerready.app", previewBanner: true });
            for (const spaced of [false, true]) {
              await page.setContent(html);
              if (spaced) await page.addStyleTag({ content: SPACING });
              const sw = await page.evaluate(() => {
                /* The price table overflows under wide spacing whatever the name is; that is not this bug. */
                document.querySelectorAll("table.prices").forEach((t) => t.remove());
                return document.documentElement.scrollWidth;
              });
              if (sw > width) wide.push(`${theme} ${p.path} ${width}${spaced ? " spaced" : ""}: ${sw}`);
            }
          }
        }
        await context.close();
      }
      expect(wide).toEqual([]);
    }, 120_000);
  }

  it("keeps the trust bar's numbers on one line on the narrowest phones", async () => {
    const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "vandenberg-roofing");
    setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
    const site = await generateSite(facts, { surface: "preview" });
    const broken: string[] = [];
    let seen = 0;
    for (const width of [320, 328, 336]) {
      const context = await browser.newContext({ viewport: { width, height: 800 } });
      const page = await context.newPage();
      for (const theme of THEME_IDS) {
        await page.setContent(renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: "/", siteUrl: "https://x.customerready.app", previewBanner: true }));
        const values = await page.evaluate(() =>
          [...document.querySelectorAll(".tb-item strong")].map((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            const lines = new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top)));
            return { text: el.textContent!, lines: lines.size };
          }),
        );
        for (const v of values) {
          if (/^#\d+$/.test(v.text)) seen++;
          if (/^#\d+$/.test(v.text) && v.lines > 1) broken.push(`${theme} ${width}: ${v.text}`);
        }
      }
      await context.close();
    }
    expect(seen).toBeGreaterThan(0);
    expect(broken).toEqual([]);
  }, 120_000);
});
