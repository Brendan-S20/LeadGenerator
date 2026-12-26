import { existsSync, readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FONT_RESPONSE_HEADERS, fontFileForPath } from "@/lib/design/fonts/serve";
import { THEME_IDS, type ThemeId } from "@/lib/design/themes";
import { optionsFor } from "@/lib/design/variation";
import { generateSite } from "@/lib/pipeline/run";
import { loadFixtureProof } from "@/lib/pipeline/fixture-proof";
import { ownerMediaPath, type OwnerPhotoMap, type OwnerPhotoRender } from "@/lib/photos/owner";
import type { SlotKind } from "@/lib/photos/slots";
import { setProviders } from "@/lib/providers";
import { fakeModelProvider } from "@/lib/providers/models/fake";
import { BusinessFacts, type ProofFeed, type SitePage, type SitePlan } from "@/lib/schemas/site";
import { renderSite } from "./html";

/**
 * The fold guarantee, docs/05 section 6.1, as a standing test. BACKLOG 10k.
 *
 * The rule [M]: at a stock 390x844 load, no fold content intersects the call
 * bar. It was measured once by hand and then held by a sentence ("depends on
 * the header being at least 66px tall"). This measures it on every run, in
 * Chromium, with the theme fonts served from the page's own origin the way a
 * tenant host serves them, so the face that sets the hero is the face that
 * decides where it ends.
 *
 * What is loaded: both fixtures (vandenberg-roofing has material, bare-listing
 * has four facts and is the median prospect), every page each one generates,
 * in all five themes and every hero motif a theme has (the motif is the axis
 * that recomposes the first screen), without the preview notice (the harder
 * case: less above the hero), the home page once more with it, and the home
 * page again with the owner's photos filled, since the hero photo is the other
 * thing that changes the first screen. Accent and rhythm are not iterated:
 * one is colour and the other lives below the fold.
 *
 * What is asserted, per load:
 *   1. The rule itself: zero elements painted in the first viewport intersect
 *      the call bar's box within that viewport.
 *   2. The mechanism that makes 1 hold for any content (6.1's sticky clamp):
 *      the bar sits wholly below the first viewport.
 *   3. The dependency 6.1 held in prose: the header, with the preview notice
 *      when there is one, is at least as tall as the bar, because the hero's
 *      `min-height: calc(100svh - var(--callbar-h))` only clears the fold when
 *      what sits above the hero makes up the bar's height.
 *   4. The bar still works, so 1 to 3 cannot pass by the bar disappearing:
 *      scrolled into the content, it is pinned to the bottom of the screen,
 *      or released at the end of the content on a page too short to pin it.
 *   5. No horizontal overflow at 390.
 *
 * Runtime: one Chromium, one local server, 165 loads plus four planted
 * failures, four pages at a time: about 15 seconds measured on 2026-09-28. It
 * sits in the default suite, in its own vitest worker like every file, because
 * a guarantee that runs only when someone remembers it is prose again. It
 * needs a Chromium: Playwright's own (`npx playwright install chromium`) or
 * CHROMIUM_PATH. With neither it fails and says so; it does not skip.
 */

const W = 390;
const H = 844;
const FIXTURES = ["vandenberg-roofing", "bare-listing"] as const;
const FIXTURE_DIR = join(process.cwd(), "src", "lib", "pipeline", "__fixtures__");

interface Generated {
  facts: BusinessFacts;
  plan: SitePlan;
  pages: SitePage[];
  proof?: ProofFeed;
}

interface Measure {
  barTop: number;
  barBottom: number;
  barHeight: number;
  above: number;
  hits: string[];
  /** Scrolled into the content: the bar's bottom, and where a working sticky bar's bottom must be. */
  pinned: { bottom: number; expected: number } | null;
  scrollWidth: number;
}

const generated = new Map<string, Generated>();
const docs = new Map<string, string>();
let server: Server;
let origin = "";
let browser: Browser;
let image: { webp: Buffer; avif: Buffer };

async function launch(): Promise<Browser> {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  if (existsSync(explicit)) {
    try {
      return await chromium.launch({ executablePath: explicit });
    } catch {
      // fall through to Playwright's own browser
    }
  }
  try {
    return await chromium.launch();
  } catch (err) {
    throw new Error(
      `The fold test needs Chromium. Run \`npx playwright install chromium\` or set CHROMIUM_PATH. ${String(err)}`,
    );
  }
}

function ownerPhotos(): OwnerPhotoMap {
  const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
  const photo = (slot: SlotKind, n: number): OwnerPhotoRender => ({
    mediaId: id(n),
    slot,
    variants: {
      avif: { 640: ownerMediaPath(id(n), 640, "avif"), 1280: ownerMediaPath(id(n), 1280, "avif") },
      webp: { 640: ownerMediaPath(id(n), 640, "webp"), 1280: ownerMediaPath(id(n), 1280, "webp") },
    },
    width: 2400,
    height: 1600,
    alt: `A ${slot.replace("_", " ")} photo`,
  });
  return { hero: photo("hero", 1), job_before: photo("job_before", 2), job_after: photo("job_after", 3), crew: photo("crew", 4) };
}

beforeAll(async () => {
  for (const fixture of FIXTURES) {
    const dir = join(FIXTURE_DIR, fixture);
    setProviders({
      models: fakeModelProvider(dir),
      places: null as never,
      gbp: null as never,
      domains: null as never,
      email: null as never,
      outbound: null as never,
    });
    const facts = BusinessFacts.parse(JSON.parse(readFileSync(join(dir, "facts.json"), "utf8")) as unknown);
    const proof = existsSync(join(dir, "proof.json")) ? loadFixtureProof(dir) : undefined;
    const result = await generateSite(facts, { ...(proof ? { proof } : {}), surface: "preview" });
    generated.set(fixture, { facts, plan: result.plan, pages: result.pages, ...(proof ? { proof } : {}) });
  }

  const base = sharp({ create: { width: 240, height: 160, channels: 3, background: "#6b6f68" } });
  image = { webp: await base.clone().webp().toBuffer(), avif: await base.clone().avif().toBuffer() };

  server = createServer((req, res) => {
    const path = (req.url ?? "/").split("?")[0]!;
    const font = fontFileForPath(path);
    if (font) {
      res.writeHead(200, FONT_RESPONSE_HEADERS);
      res.end(font);
      return;
    }
    const media = /^\/_media\/[0-9a-f-]+\/\d+\.(webp|avif)$/.exec(path);
    if (media) {
      res.writeHead(200, { "content-type": `image/${media[1]}` });
      res.end(media[1] === "webp" ? image.webp : image.avif);
      return;
    }
    const doc = docs.get(path);
    res.writeHead(doc ? 200 : 404, { "content-type": "text/html; charset=utf-8" });
    res.end(doc ?? "not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launch();
}, 60_000);

afterAll(async () => {
  /* The margin 6.1 used to state in prose ("every theme clears by 34px or
     more"), now measured on every run. Assertion 3 is the floor. */
  if (minClearance.size > 0) console.log(`fold: thinnest header clearance over the call bar ${Math.min(...minClearance.values()).toFixed(1)}px`);
  await browser?.close();
  await new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve()));
  /* The same 60s budget as beforeAll: closing Chromium under a loaded full run
     overran vitest's 10s default hook timeout and failed the file with every
     test green (#548). */
}, 60_000);

/** Measured in the page. Kept free of closures over test scope: it is serialized into the browser. */
function measureInPage(): Omit<Measure, "pinned"> {
  const vh = window.innerHeight;
  const bar = document.querySelector(".callbar");
  if (!bar) return { barTop: -1, barBottom: -1, barHeight: 0, above: 0, hits: ["no .callbar"], scrollWidth: document.documentElement.scrollWidth };
  const b = bar.getBoundingClientRect();
  /* The part of the bar inside the first viewport. Empty when the clamp holds. */
  const top = Math.max(b.top, 0);
  const bottom = Math.min(b.bottom, vh);
  const hits: string[] = [];
  if (bottom > top) {
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (bar.contains(el) || el.contains(bar)) continue;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom <= 0 || r.top >= vh) continue;
      const style = getComputedStyle(el);
      if (style.visibility === "hidden" || style.display === "contents") continue;
      if (r.right > b.left && r.left < b.right && r.bottom > top && r.top < bottom) {
        hits.push(`${el.tagName.toLowerCase()}.${(el.getAttribute("class") ?? "").split(" ").join(".")} at ${Math.round(r.top)}`);
      }
    }
  }
  const header = document.querySelector("body > header")?.getBoundingClientRect().height ?? 0;
  const notice = document.querySelector("body > .notice")?.getBoundingClientRect().height ?? 0;
  return {
    barTop: b.top,
    barBottom: b.bottom,
    barHeight: b.height,
    above: header + notice,
    hits,
    scrollWidth: document.documentElement.scrollWidth,
  };
}

async function measure(page: Page, key: string): Promise<Measure> {
  await page.goto(`${origin}${key}`, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const m = await page.evaluate(measureInPage);
  /* Scroll just past the hero, into the content, and read the bar again. */
  const pinned = await page.evaluate(() => {
    const tail = document.querySelector(".tail");
    const bar = document.querySelector(".callbar");
    if (!tail || !bar) return null;
    /* Instant: the theme sets smooth scrolling, which would still be moving when this reads. */
    window.scrollTo({ top: tail.getBoundingClientRect().top + window.scrollY + 40, behavior: "instant" });
    /* Where a working sticky bar must be: pinned to the bottom of the
       screen, or, on a page whose content ends above that, released at the
       end of the content (6.1: it no longer sits on the footer). */
    const expected = Math.min(window.innerHeight, tail.getBoundingClientRect().bottom);
    return { bottom: bar.getBoundingClientRect().bottom, expected };
  });
  return { ...m, pinned };
}

function problems(label: string, m: Measure): string[] {
  const out: string[] = [];
  if (m.hits.length > 0) out.push(`${label}: fold content under the call bar: ${m.hits.slice(0, 4).join("; ")}`);
  if (m.barTop < H) out.push(`${label}: the call bar enters the first screen, top ${m.barTop.toFixed(1)} < ${H}`);
  if (m.above < m.barHeight) out.push(`${label}: header and notice ${m.above.toFixed(1)}px, shorter than the ${m.barHeight.toFixed(1)}px bar the hero clamp depends on`);
  if (m.pinned === null || Math.abs(m.pinned.bottom - m.pinned.expected) > 1) {
    out.push(`${label}: scrolled into the content the bar is not pinned (bottom ${m.pinned?.bottom}, expected ${m.pinned?.expected})`);
  }
  if (m.scrollWidth > W) out.push(`${label}: horizontal overflow, scrollWidth ${m.scrollWidth}`);
  return out;
}

/**
 * Runs loads a few at a time, each worker on its own phone-sized page. A fresh
 * navigation resets scroll and layout; the font files stay in the memory cache,
 * which changes nothing measured since every load waits for `document.fonts.ready`.
 */
async function pool<T>(items: readonly T[], size: number, run: (page: Page, item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
      const page = await context.newPage();
      try {
        while (next < items.length) await run(page, items[next++]!);
      } finally {
        await context.close();
      }
    }),
  );
}

const minClearance = new Map<string, number>();

describe("the fold guarantee at 390x844 (docs/05 6.1, BACKLOG 10k)", () => {
  for (const fixture of FIXTURES) {
    for (const themeId of THEME_IDS) {
      it(`${fixture} in ${themeId}: every page, every hero motif, with and without the notice`, async () => {
        const g = generated.get(fixture)!;
        const plan: SitePlan = { ...g.plan, theme: themeId as ThemeId };
        const loads: { key: string; label: string }[] = [];
        for (const motif of optionsFor("motif", themeId)) {
          for (const page of g.pages) {
            /* The notice sits above the header on every page alike, so it is
               loaded on the home page; every page loads without it, which is
               the harder case for the fold (less above the hero). */
            for (const banner of page.path === "/" ? [false, true] : [false]) {
              const key = `/${fixture}/${themeId}/${motif}/${banner ? "notice" : "live"}${page.path === "/" ? "/index" : page.path}`;
              docs.set(
                key,
                renderSite({
                  facts: g.facts,
                  plan,
                  pages: g.pages,
                  activePath: page.path,
                  siteUrl: `https://${fixture}.customerready.app`,
                  previewBanner: banner,
                  presentation: { theme: themeId, motif },
                  ...(g.proof ? { proof: g.proof } : {}),
                }),
              );
              loads.push({ key, label: `${themeId}/${motif} ${banner ? "preview" : "live"} ${page.path}` });
            }
          }
          const key = `/${fixture}/${themeId}/${motif}/photos/index`;
          docs.set(
            key,
            renderSite({
              facts: g.facts,
              plan,
              pages: g.pages,
              activePath: "/",
              siteUrl: `https://${fixture}.customerready.app`,
              presentation: { theme: themeId, motif },
              ownerPhotos: ownerPhotos(),
              ...(g.proof ? { proof: g.proof } : {}),
            }),
          );
          loads.push({ key, label: `${themeId}/${motif} live, owner photos /` });
        }

        const found: string[] = [];
        let clearance = Infinity;
        await pool(loads, 4, async (page, { key, label }) => {
          const m = await measure(page, key);
          found.push(...problems(`${fixture} ${label}`, m));
          clearance = Math.min(clearance, m.above - m.barHeight);
        });
        minClearance.set(`${fixture}/${themeId}`, clearance);
        expect(found).toEqual([]);
        expect(loads.length).toBeGreaterThanOrEqual(9);
      }, 120_000);
    }
  }

  /* The test proves it can fail. Each plant is one stylesheet line appended to
     a real render; removing the corresponding check turns its case green. */
  it("goes red on the regressions it exists for", async () => {
    const base = (fixture: (typeof FIXTURES)[number]) => {
      const g = generated.get(fixture)!;
      return renderSite({
        facts: g.facts,
        plan: { ...g.plan, theme: "foundry" },
        pages: g.pages,
        activePath: "/",
        siteUrl: `https://${fixture}.customerready.app`,
        ...(g.proof ? { proof: g.proof } : {}),
      });
    };
    const thin = base("bare-listing");
    const long = base("vandenberg-roofing");
    const plant = (html: string, css: string) => html.replace("</head>", `<style>${css}</style></head>`);
    const cases: Array<[string, string, RegExp[]]> = [
      /* The pre 6.1 design: a fixed bar sits on the first screen. */
      ["fixed", plant(thin, ".callbar{position:fixed;left:0;right:0}"), [/enters the first screen/, /fold content under the call bar/]],
      /* A header under the bar's height: on the thin fixture the hero clamp no longer clears the fold. */
      ["short-header", plant(thin, "body>header{height:40px;overflow:hidden}"), [/shorter than/, /enters the first screen/]],
      /* No longer sticky: nothing on the first screen, and nothing pinned either. Needs a page long enough to pin. */
      ["not-sticky", plant(long, ".callbar{position:static}"), [/not pinned/]],
      ["overflow", plant(thin, "footer{min-width:420px}"), [/horizontal overflow/]],
    ];
    await pool(cases, 4, async (page, [name, html, expected]) => {
      const key = `/planted/${name}`;
      docs.set(key, html);
      const found = problems(name, await measure(page, key)).join("\n");
      for (const re of expected) expect(found, name).toMatch(re);
    });
  }, 60_000);
});
