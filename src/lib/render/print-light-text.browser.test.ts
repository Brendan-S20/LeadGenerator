import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { THEME_IDS } from "@/lib/design/themes";
import { generateSite } from "@/lib/pipeline/run";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts } from "@/lib/schemas/site";
import { renderSite } from "./html";

/**
 * Issue #825: browsers leave backgrounds off paper unless the element asks to keep them, so light text printed pale
 * grey or white on white. On every page of every theme, whatever paints behind a light text must be kept in print.
 */

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

it.each(THEME_IDS)("%s: no light text loses its background in print", async (theme) => {
  const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "vandenberg-roofing");
  setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")));
  const site = await generateSite(facts, { surface: "preview" });
  const page = await browser.newPage({ viewport: { width: 816, height: 1056 } });
  await page.emulateMedia({ media: "print" });
  let light = 0;
  const lost: string[] = [];
  for (const p of site.pages) {
    await page.setContent(renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: p.path, siteUrl: "https://x.customerready.app" }));
    const found = await page.evaluate(() => {
      const kept = (el: Element) => getComputedStyle(el).getPropertyValue("print-color-adjust") === "exact";
      const paints = (el: Element) => {
        const s = getComputedStyle(el);
        return s.backgroundImage !== "none" || !/, 0\)$/.test(s.backgroundColor);
      };
      const out: { text: string; ok: boolean }[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const el = n.parentElement!;
        const text = n.textContent!.trim();
        if (!text || !el.checkVisibility()) continue;
        const [r, g, b] = getComputedStyle(el).color.match(/[\d.]+/g)!.slice(0, 3).map((v) => {
          const c = Number(v) / 255;
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
        }) as [number, number, number];
        if (1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05) >= 3) continue;
        let ground: Element | null = el;
        while (ground && ground !== document.body && !paints(ground)) ground = ground.parentElement;
        /* The body's background is painted by the page through html, so both must keep it. */
        const onPage = !ground || ground === document.body;
        out.push({ text: text.slice(0, 40), ok: onPage ? kept(document.body) && kept(document.documentElement) : kept(ground!) });
      }
      return out;
    });
    light += found.length;
    lost.push(...found.filter((f) => !f.ok).map((f) => `${p.path} ${f.text}`));
  }
  await page.close();
  expect(light).toBeGreaterThan(0);
  expect(lost).toEqual([]);
}, 120_000);
