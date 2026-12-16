import { existsSync } from "node:fs";
import { chromium, type Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { readySamples, SAMPLE_SHOT_AT } from "@/app/control/samples/_lib/build";

/**
 * On a phone the call bar sits over the bottom of the page. A link or button that takes keyboard focus while it is
 * inside that strip counts as "in view" to the browser, so it did not scroll and stayed hidden behind the bar. Only
 * pages that draw the quote form carried the bottom scroll padding that prevents it; every other page (About, the
 * service pages) did not. Every rendered page now has it.
 */
const PHONE = { width: 375, height: 667 };

let browser: Browser;
beforeAll(async () => {
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
}, 60_000);
afterAll(async () => {
  await browser?.close();
}, 30_000);

describe.skipIf(!existsSync(chromium.executablePath()) && !existsSync("/opt/pw-browsers/chromium"))(
  "a focused control is never left behind the call bar on a phone",
  () => {
    const samples = readySamples(undefined, SAMPLE_SHOT_AT);

    async function hiddenByCallBar(html: string): Promise<string[]> {
      const page = await browser.newPage({ viewport: PHONE, hasTouch: true, isMobile: true });
      try {
        await page.route("**/*", (route) => (route.request().url().startsWith("data:") ? route.continue() : route.abort()));
        await page.setContent(html, { waitUntil: "domcontentloaded" });
        await page.addStyleTag({ content: "html{scroll-behavior:auto!important}" });
        const count = await page.evaluate(() => {
          const all = Array.from(document.querySelectorAll<HTMLElement>("a[href],button,input,select,textarea,summary"));
          (window as unknown as { __f: HTMLElement[] }).__f = all.filter(
            (e) => e.tabIndex >= 0 && !(e as HTMLButtonElement).disabled && e.getBoundingClientRect().width > 0 && !e.closest(".callbar,header"),
          );
          return (window as unknown as { __f: HTMLElement[] }).__f.length;
        });
        const hidden: string[] = [];
        for (let i = 0; i < count; i++) {
          // Put the control inside the call bar's strip, as a swipe that stops there would, then Tab onto it.
          const ready = await page.evaluate((i) => {
            const all = (window as unknown as { __f: HTMLElement[] }).__f;
            const bar = document.querySelector(".callbar");
            if (!bar) return false;
            const barTop = bar.getBoundingClientRect().top;
            window.scrollTo(0, window.scrollY + all[i]!.getBoundingClientRect().top - (barTop + 4));
            const before = i > 0 ? all[i - 1]! : document.body;
            if (before instanceof HTMLElement && before !== document.body) before.focus({ preventScroll: true });
            return i > 0;
          }, i);
          if (!ready) continue;
          await page.keyboard.press("Tab");
          const verdict = await page.evaluate((i) => {
            const el = document.activeElement as HTMLElement;
            // The call bar's own links sit between some controls in tab order; Tab may land on one of those instead.
            if (el !== (window as unknown as { __f: HTMLElement[] }).__f[i]) return { under: 0, label: "" };
            const bar = document.querySelector(".callbar")!.getBoundingClientRect();
            const r = el.getBoundingClientRect();
            const under = Math.max(0, Math.min(r.bottom, bar.bottom) - Math.max(r.top, bar.top));
            return { under, label: `${el.tagName} ${(el.textContent ?? "").trim().slice(0, 30)}` };
          }, i);
          if (verdict.under > 1) hidden.push(`${verdict.label} (${Math.round(verdict.under)}px under the bar)`);
        }
        return hidden;
      } finally {
        await page.close();
      }
    }

    it("covers the pages that have no quote form", async () => {
      let checked = 0;
      for (const s of samples) {
        for (const [path, html] of Object.entries(s.pages)) {
          if (html.includes('class="nl-lead"')) continue;
          checked++;
          expect(await hiddenByCallBar(html), `${s.slug}${path}`).toEqual([]);
        }
      }
      expect(checked).toBeGreaterThan(0);
    }, 120_000);

    it("every rendered page carries the bottom scroll padding exactly once", () => {
      for (const s of samples) {
        for (const [path, html] of Object.entries(s.pages)) {
          const found = html.match(/html\{scroll-padding-bottom:calc\(var\(--callbar-h,66px\) \+ 16px\)\}/g)?.length;
          expect(found, `${s.slug}${path}`).toBe(1);
        }
      }
    });
  },
);
