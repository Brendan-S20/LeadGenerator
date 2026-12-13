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
 * Issue #712: Windows high contrast (forced colours) paints every fill in the
 * system background, so a button drawn by its fill alone becomes bare text.
 * Every button-shaped control on every page of every theme must keep a visible edge.
 */

let browser: Browser;
const pages: [string, string][] = [];

beforeAll(async () => {
  const path = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
  const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "vandenberg-roofing");
  setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
  const site = await generateSite(facts, { surface: "preview" });
  for (const theme of THEME_IDS) {
    for (const p of site.pages) {
      const html = renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: p.path, siteUrl: "https://x.customerready.app" });
      pages.push([`${theme} ${p.path}`, html]);
    }
  }
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("buttons in forced colours (#712)", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`keeps an edge on every button, ${scheme}`, async () => {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, forcedColors: "active", colorScheme: scheme });
      const page = await context.newPage();
      const bare: string[] = [];
      let checked = 0;
      for (const [label, html] of pages) {
        await page.setContent(html);
        const found = await page.evaluate(() => {
          const out: { name: string; edged: boolean }[] = [];
          for (const el of document.querySelectorAll<HTMLElement>(".btn,.hcall,.nl-send")) {
            if (!el.getClientRects().length) continue;
            const s = getComputedStyle(el);
            /* A theme whose second action is designed as an underlined text link keeps that look. */
            if (s.textDecorationLine.includes("underline")) continue;
            const outline = s.outlineStyle !== "none" && parseFloat(s.outlineWidth) > 0;
            const border = [
              [s.borderTopStyle, s.borderTopWidth],
              [s.borderLeftStyle, s.borderLeftWidth],
              [s.borderRightStyle, s.borderRightWidth],
              [s.borderBottomStyle, s.borderBottomWidth],
            ].every(([style, width]) => style !== "none" && parseFloat(width!) > 0);
            out.push({ name: `${el.className} "${el.textContent?.trim().slice(0, 30)}"`, edged: outline || border });
          }
          return out;
        });
        checked += found.length;
        for (const f of found) if (!f.edged) bare.push(`${label}: ${f.name}`);
      }
      await context.close();
      expect(checked).toBeGreaterThan(0);
      expect(bare).toEqual([]);
    }, 120_000);
  }
});
