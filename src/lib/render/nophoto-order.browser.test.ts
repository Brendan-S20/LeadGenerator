import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { THEMES, THEME_IDS } from "@/lib/design/themes";
import { generateSite } from "@/lib/pipeline/run";
import { ownerMediaPath, type OwnerPhotoMap } from "@/lib/photos/owner";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { renderSite } from "./html";

/**
 * docs/05 7.0: on a phone, a hero with no photograph sets the headline and
 * buttons before the type plate. Both cases, in every theme: no photo slot
 * (lean), and a slot still waiting for its photo.
 */
const DIR = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__", "bare-listing");

let browser: Browser;
let facts: BusinessFacts;
let plan: SitePlan;
let pages: SitePage[];

beforeAll(async () => {
  setProviders({ models: fakeModelProvider(DIR), places: null as never, gbp: null as never, domains: null as never, email: null as never, outbound: null as never });
  facts = BusinessFacts.parse(JSON.parse(readFileSync(join(DIR, "facts.json"), "utf8")) as unknown);
  ({ plan, pages } = await generateSite(facts, { surface: "preview" }));
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = await chromium.launch(existsSync(explicit) ? { executablePath: explicit } : {});
}, 60_000);
afterAll(async () => {
  await browser?.close();
}, 60_000);

const photo: OwnerPhotoMap = {
  hero: {
    mediaId: "00000000-0000-4000-8000-000000000001",
    slot: "hero",
    variants: { avif: { 640: ownerMediaPath("00000000-0000-4000-8000-000000000001", 640, "avif") }, webp: { 640: ownerMediaPath("00000000-0000-4000-8000-000000000001", 640, "webp") } },
    width: 2400,
    height: 1600,
    alt: "A hero photo",
  },
};

/** The home page with the hero's photo slot taken away, or put there. */
function html(theme: (typeof THEME_IDS)[number], slot: boolean, notice: boolean, ownerPhotos?: OwnerPhotoMap): string {
  const home = pages.map((p) =>
    p.path !== "/" ? p : { ...p, sections: p.sections.map((s) => (s.kind === "hero" ? { ...s, imageSlot: slot ? "hero" : undefined } : s)) },
  );
  return renderSite({ facts, plan: { ...plan, theme }, pages: home, activePath: "/", siteUrl: "https://bare-listing.customerready.app", previewBanner: notice, presentation: { theme }, ...(ownerPhotos ? { ownerPhotos } : {}) });
}

async function boxes(doc: string, width: number) {
  const page = await browser.newPage({ viewport: { width, height: 844 } });
  await page.setContent(doc);
  const m = await page.evaluate(() => {
    const box = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    const copy = box(".hero .hero-copy");
    const visual = box(".hero .visual");
    const button = box(".hero .btn.solid");
    return { copyTop: copy.top, copyBottom: copy.bottom, visualTop: visual.top, buttonBottom: button.bottom };
  });
  await page.close();
  return m;
}

describe("a hero with no photograph, on a phone", () => {
  for (const theme of THEME_IDS) {
    for (const slot of [false, true]) {
      it(`${theme}, ${slot ? "slot showing the plate" : "no photo slot"}: copy and button before the plate`, async () => {
        for (const notice of [false, true]) {
          const m = await boxes(html(theme, slot, notice), 390);
          expect(m.visualTop).toBeGreaterThanOrEqual(m.copyBottom - 1);
          expect(m.buttonBottom).toBeLessThanOrEqual(844);
        }
      });
    }
  }

  it("leaves a real photo where it was: the bleed hero still leads with it", async () => {
    const theme = THEME_IDS.find((t) => THEMES[t].layout.hero === "bleed")!;
    const m = await boxes(html(theme, true, false, photo), 390);
    expect(m.visualTop).toBeLessThan(m.copyTop);
  });
});
