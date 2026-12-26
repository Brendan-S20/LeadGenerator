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

/** Call, Text and Prices share the phone call bar without spilling, in every theme. */

let browser: Browser;

beforeAll(async () => {
  const path = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(path) ? { executablePath: path } : {});
}, 60_000);

afterAll(async () => {
  await browser?.close();
}, 60_000);

describe("call bar with three actions", () => {
  it("fits Call, Text and Prices at 320 and 390", async () => {
    const dir = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "cobbanridge-roofing");
    setProviders({ models: fakeModelProvider(dir), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
    const facts = BusinessFacts.parse({ ...JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")), acceptsTexts: true });
    const site = await generateSite(facts, { surface: "preview" });
    const bad: string[] = [];
    for (const width of [320, 390]) {
      const context = await browser.newContext({ viewport: { width, height: 700 } });
      const page = await context.newPage();
      for (const theme of THEME_IDS) {
        await page.setContent(renderSite({ facts, plan: { ...site.plan, theme }, pages: site.pages, activePath: "/", siteUrl: "https://x.customerready.app" }));
        const bar = await page.evaluate(() =>
          [...document.querySelectorAll<HTMLAnchorElement>(".callbar a")].map((a) => {
            const box = a.getBoundingClientRect();
            return { text: (a.textContent ?? "").trim(), left: box.left, right: box.right, height: box.height, spill: a.scrollWidth - a.clientWidth };
          }),
        );
        const where = `${theme} ${width}`;
        const labels = bar.map((a) => a.text.replace(/\s*\(.*$/, ""));
        if (labels.join(",") !== "Call,Text,Prices") bad.push(`${where}: ${labels.join(",")}`);
        for (const a of bar) {
          if (a.left < -1 || a.right > width + 1 || a.spill > 1 || a.height < 44) bad.push(`${where}: ${a.text} ${Math.round(a.left)}..${Math.round(a.right)} h${Math.round(a.height)} spill ${a.spill}`);
        }
      }
      await context.close();
    }
    expect(bad).toEqual([]);
  }, 180_000);
});
