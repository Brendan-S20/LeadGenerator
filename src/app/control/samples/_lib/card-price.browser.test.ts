import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/pipeline/qa";
import { buildSample, SAMPLE_SHOT_AT } from "./build";
import { sampleRegistry } from "./registry";

/**
 * A price on a service card sits in `.meta`. On an inverted band the list
 * rule paints every `.meta` in the band's light colour so it reads on ink.
 * Cards on that band are light plates, so the same rule hides the price.
 * Cobbanridge (manor) is the page where that showed: three cream prices on
 * cream cards. The plate's price stays ink.
 */

const SLUGS = ["cobbanridge-roofing", "tessaloma-plumbing", "halvernook-heating-cooling"] as const;

let browser: Browser;

beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 120_000);

afterAll(async () => {
  await browser?.close();
}, 120_000); // closing Chromium is slow on a loaded machine; the default hook timeout is 10s (#559)

function hex(rgb: string): string {
  const parts = rgb.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)/);
  if (!parts) throw new Error(`not a colour: ${rgb}`);
  return parts
    .slice(1)
    .map((n) => Number(n).toString(16).padStart(2, "0"))
    .join("");
}

describe("service-card prices on an inverted band", () => {
  it("stay dark on the light card, including Cobbanridge's three prices", async () => {
    const page = await browser.newPage();
    try {
      const seen: string[] = [];
      for (const slug of SLUGS) {
        const entry = sampleRegistry().find((e) => e.slug === slug)!;
        const built = buildSample(entry, "https://customerready.app", SAMPLE_SHOT_AT);
        expect(built.status, slug).toBe("ready");
        if (built.status !== "ready") continue;
        await page.setContent(built.pages["/"]!, { waitUntil: "domcontentloaded" });
        const rows = await page.evaluate(() => {
          const read = (el: Element) => {
            const card = el.closest("li");
            const band = el.closest(".band");
            return {
              text: el.textContent ?? "",
              color: getComputedStyle(el).color,
              card: card ? getComputedStyle(card).backgroundColor : "",
              band: band ? getComputedStyle(band).color : "",
            };
          };
          return {
            cards: [...document.querySelectorAll(".band.invert .items.cards h3 .meta")].map(read),
            lists: [...document.querySelectorAll(".band.invert .items:not(.cards) h3 .meta")].map(read),
          };
        });
        for (const row of rows.cards) {
          expect(row.color, `${slug} ${row.text}`).not.toBe(row.card);
          expect(contrastRatio(hex(row.color), hex(row.card)), `${slug} ${row.text} ${row.color} on ${row.card}`).toBeGreaterThanOrEqual(4.5);
          seen.push(row.text);
        }
        for (const row of rows.lists) {
          expect(row.color, `${slug} list price ${row.text}`).toBe(row.band);
        }
      }
      expect(seen).toEqual(expect.arrayContaining(["$9,500 to $17,000", "$350 to $1,200", "$9 to $15 per foot, put up and sealed"]));
    } finally {
      await page.close();
    }
  }, 60_000);
});
