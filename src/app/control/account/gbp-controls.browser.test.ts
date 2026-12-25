import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import { GBP_CONSENT_WORDING } from "@/app/_lib/gbp/consent";
import { MANAGER_UNAVAILABLE_LINE } from "@/app/_lib/gbp/manager-copy";
import type { OwnerControlsView } from "@/app/_lib/gbp/owner-controls";
import { CHANGES_HEADING, CHANGES_SAVED_LINE, PERMISSION_OFF_BUTTON, PERMISSION_OFF_LINE, PERMISSION_ON_BUTTON, PERMISSION_ON_HEADING, PERMISSION_ON_LINE, PERMISSIONS_HEADING, PUT_BACK_LINE } from "@/app/_lib/gbp/owner-controls-copy";
import { PROFILE_SYNC_LEAD } from "@/app/_lib/gbp/profile-panel";
import { PROFILE_CHANGE_UNCONFIRMED_LINE } from "@/app/_lib/gbp/unconfirmed-copy";
import { GbpChangesSection, GbpPermissionOnSection, GbpPermissionsSection } from "./gbp-controls";

/**
 * Issue #64: the change questions and off switches on /account at 320, 390 and
 * 1280 px. Renders the components directly (they are dark behind GBP_ENABLED);
 * every value is made up. Screenshots go to out/screenshots/gbp-controls.
 */

const OUT = join(process.cwd(), "out/screenshots/gbp-controls");
const noop = async (): Promise<void> => {};
const words = (p: "profile_info" | "site_reviews") => ({ permission: p, words: String(GBP_CONSENT_WORDING[p]) });
const question = (id: string, location: number) => ({
  id,
  location,
  changes: [
    { field: "phone" as const, label: "Phone", after: "(555) 010-0123", putsBack: true as const },
    { field: "websiteUri" as const, label: "Website", after: `https://www.${"a-long-business-name-".repeat(4)}example.com/` },
  ],
});
const view = (patch: Partial<OwnerControlsView>): OwnerControlsView => ({ on: [], offOnly: [], questions: [], canApprove: false, answered: false, ...patch });
const both = view({ on: [words("profile_info"), words("site_reviews")], questions: [question("q1", 1), question("q2", 2)], canApprove: true });

interface Case {
  readonly view: OwnerControlsView;
  readonly answer?: string;
  readonly off?: string;
  readonly headings: readonly string[];
  readonly expect: string;
  readonly buttons: number;
}

const CASES: Record<string, Case> = {
  open: { view: both, headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: "(555) 010-0123", buttons: 6 },
  "dismiss-only": { view: { ...both, questions: [question("q1", 1)], canApprove: false }, headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: "(555) 010-0123", buttons: 3 },
  saved: { view: { ...both, questions: [], answered: true }, answer: "saved", headings: [PERMISSIONS_HEADING], expect: CHANGES_SAVED_LINE, buttons: 2 },
  "saved-one-left": { view: { ...both, questions: [question("q2", 2)], answered: true }, answer: "saved", headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: CHANGES_SAVED_LINE, buttons: 4 },
  "failed-none-left": { view: { ...both, questions: [] }, answer: "failed", headings: [PERMISSIONS_HEADING], expect: MANAGER_UNAVAILABLE_LINE, buttons: 2 },
  "reviews-not-shown": { view: view({ on: [words("profile_info")], offOnly: ["site_reviews"] }), headings: [PERMISSIONS_HEADING], expect: PERMISSION_OFF_BUTTON.site_reviews, buttons: 2 },
  "reviews-not-shown-only": { view: view({ offOnly: ["site_reviews"] }), headings: [], expect: PERMISSION_OFF_BUTTON.site_reviews, buttons: 1 },
  "reviews-not-shown-failed": { view: view({ offOnly: ["site_reviews"] }), off: "failed", headings: [], expect: MANAGER_UNAVAILABLE_LINE, buttons: 1 },
  "profile-off": { view: view({ on: [words("site_reviews")] }), off: "profile_info", headings: [PERMISSIONS_HEADING], expect: PERMISSION_OFF_LINE.profile_info, buttons: 1 },
  "all-off": { view: view({}), off: "site_reviews", headings: [PERMISSIONS_HEADING], expect: PERMISSION_OFF_LINE.site_reviews, buttons: 0 },
  failed: { view: both, answer: "failed", off: "failed", headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: MANAGER_UNAVAILABLE_LINE, buttons: 6 },
  // Location 1 has a change we could not confirm; location 2 keeps its button.
  "one-unconfirmed": { view: { ...both, questions: [{ ...question("q1", 1), checking: true, unconfirmed: true }, question("q2", 2)] }, headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: PROFILE_CHANGE_UNCONFIRMED_LINE, buttons: 5 },
  "all-unconfirmed": { view: { ...both, questions: [{ ...question("q1", 1), checking: true, unconfirmed: true }] }, headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: PROFILE_CHANGE_UNCONFIRMED_LINE, buttons: 3 },
  // A send still in flight, or one Google accepted: no button and no words about it.
  "open-quiet": { view: { ...both, questions: [{ ...question("q1", 1), checking: true }] }, headings: [CHANGES_HEADING, PERMISSIONS_HEADING], expect: PERMISSIONS_HEADING, buttons: 3 },
};

const markup = (c: Case) =>
  renderToStaticMarkup(
    createElement(
      "main",
      { className: "np", style: { padding: "0 16px" } },
      createElement(GbpChangesSection, { view: c.view, answerAction: noop, answer: c.answer }),
      createElement(GbpPermissionsSection, { view: c.view, offAction: noop, off: c.off }),
    ),
  );

describe("markup", () => {
  it("draws nothing while the view is null", () => {
    expect(renderToStaticMarkup(createElement(GbpChangesSection, { view: null, answerAction: noop, answer: "failed" }))).toBe("");
    expect(renderToStaticMarkup(createElement(GbpPermissionsSection, { view: null, offAction: noop, off: "failed" }))).toBe("");
  });

  it("never says a permission is off, or an answer saved, when it cannot be true", () => {
    expect(markup({ ...CASES.open!, off: "profile_info" })).not.toContain(PERMISSION_OFF_LINE.profile_info);
    expect(markup({ ...CASES["profile-off"]!, answer: "saved" })).not.toContain(CHANGES_SAVED_LINE);
    // An edited address: nothing was answered.
    expect(markup({ ...CASES.open!, answer: "saved" })).not.toContain(CHANGES_SAVED_LINE);
    expect(markup({ view: view({ offOnly: ["site_reviews"] }), off: "site_reviews", headings: [], expect: "", buttons: 1 })).not.toContain(PERMISSION_OFF_LINE.site_reviews);
  });

  it("says a value was changed on Google only beside a change that puts it back, and only with an approve button", () => {
    expect(PUT_BACK_LINE).toBe("This was changed on Google. Approve to put back what you confirmed, or leave Google as it is.");
    const one = markup(CASES["dismiss-only"]!.view.canApprove ? CASES["dismiss-only"]! : { ...CASES.open!, view: { ...both, questions: [question("q1", 1)] } });
    // Two changes, one of them put back: the line appears once, with the phone.
    expect(one.split(PUT_BACK_LINE)).toHaveLength(2);
    expect(one.indexOf(PUT_BACK_LINE)).toBeLessThan(one.indexOf("<dt>Website</dt>"));
    expect(markup(CASES["dismiss-only"]!)).not.toContain(PUT_BACK_LINE);
  });

  it("an unconfirmed change shows the message and no approve button for that location only", () => {
    const html = markup(CASES["one-unconfirmed"]!).replace(/&#x27;/g, "'");
    const [first, second] = [html.slice(html.indexOf('id="gbp-v-q1"'), html.indexOf('id="gbp-v-q2"')), html.slice(html.indexOf('id="gbp-v-q2"'), html.indexOf('id="gbp-permissions"'))];
    expect(first).not.toContain('value="approve"');
    expect(first).toContain('value="dismiss"');
    expect(second).toContain('value="approve"');
    expect(html.split(PROFILE_CHANGE_UNCONFIRMED_LINE)).toHaveLength(2);
    expect(html).toContain(PROFILE_SYNC_LEAD);
    const alone = markup(CASES["all-unconfirmed"]!);
    expect(alone).not.toContain(PROFILE_SYNC_LEAD);
    expect(alone).not.toContain('value="approve"');
    expect(alone).not.toContain(PUT_BACK_LINE);
    const quiet = markup(CASES["open-quiet"]!);
    for (const gone of [PROFILE_CHANGE_UNCONFIRMED_LINE, PROFILE_SYNC_LEAD, PUT_BACK_LINE, 'value="approve"']) expect(quiet).not.toContain(gone);
  });

  it.each(["profile_info", "site_reviews"] as const)("turning %s on has its own heading, button and message", (p) => {
    const before = renderToStaticMarkup(createElement(GbpPermissionOnSection, { view: { on: [], off: [words(p)] }, onAction: noop }));
    expect(before).toContain(`id="gbp-turn-on-h">${PERMISSION_ON_HEADING}</h2>`);
    expect(before).toContain(`>${PERMISSION_ON_BUTTON[p]}</button>`);
    const after = renderToStaticMarkup(createElement(GbpPermissionOnSection, { view: { on: [p], off: [] }, onAction: noop, on: p }));
    expect(after).toContain(PERMISSION_ON_LINE[p]);
    expect(after).not.toContain(CHANGES_SAVED_LINE);
  });

  it("uses the approved words", () => {
    expect(PERMISSION_ON_HEADING).toBe("What you can turn on");
    expect(PERMISSION_ON_BUTTON).toEqual({ profile_info: "Turn on profile changes", site_reviews: "Turn on website reviews" });
    expect(PERMISSION_ON_LINE).toEqual({ profile_info: "Profile changes are turned on.", site_reviews: "Website reviews are turned on." });
  });

  it("never lists website reviews that are not shown under what is on", () => {
    const html = markup(CASES["reviews-not-shown"]!);
    const listed = html.slice(html.indexOf('id="gbp-permissions"'), html.indexOf("</section>", html.indexOf('id="gbp-permissions"')));
    expect(listed).not.toContain(PERMISSION_OFF_BUTTON.site_reviews);
    expect(markup(CASES["reviews-not-shown-only"]!)).not.toContain(PERMISSIONS_HEADING);
  });
});

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const [name, c] of Object.entries(CASES)) {
    writeFileSync(
      join(OUT, `${name}.html`),
      `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title><style>body{margin:0}${PRODUCT_SURFACE_CSS}</style></head><body>${markup(c)}</body></html>`,
      "utf8",
    );
  }
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each([320, 390, 1280])("change questions and off switches at %i px", (width) => {
  it.each(Object.keys(CASES))("the %s state fits, with headings, tappable controls and visible focus", async (name) => {
    const c = CASES[name]!;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => ({
      text: document.body.textContent ?? "",
      h2: Array.from(document.querySelectorAll("h2")).map((h) => h.textContent),
      unnamed: Array.from(document.querySelectorAll("section")).filter((s) => s.hasAttribute("aria-labelledby") && !document.getElementById(s.getAttribute("aria-labelledby")!)).length,
      docOver: document.documentElement.scrollWidth - window.innerWidth,
      short: Array.from(document.querySelectorAll("button")).filter((b) => b.getBoundingClientRect().height < 44).length,
      buttons: document.querySelectorAll("button").length,
    }));
    expect(r.text).toContain(c.expect);
    expect(r.h2).toEqual(c.headings);
    expect(r.unnamed).toBe(0);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.short, "buttons under 44 px tall").toBe(0);
    expect(r.buttons).toBe(c.buttons);
    for (let i = 0; i < c.buttons; i++) {
      await page.keyboard.press("Tab");
      const focus = await page.evaluate(() => ({ tag: document.activeElement?.tagName, outline: getComputedStyle(document.activeElement!).outlineStyle }));
      expect(focus).toEqual({ tag: "BUTTON", outline: "solid" });
    }
    if (name === "open") await page.screenshot({ path: join(OUT, `focus-${width}.png`), fullPage: true });
  });
});

const TURN_ON: Record<string, { off: Array<"profile_info" | "site_reviews">; on?: string; buttons: number }> = {
  "turn-on": { off: ["profile_info", "site_reviews"], buttons: 2 },
  "turn-on-saved": { off: ["site_reviews"], on: "profile_info", buttons: 1 },
  "turn-on-saved-reviews": { off: ["profile_info"], on: "site_reviews", buttons: 1 },
  "turn-on-failed": { off: ["profile_info"], on: "failed", buttons: 1 },
};

describe.each([320, 390, 1280])("turning a permission back on at %i px", (width) => {
  it.each(Object.keys(TURN_ON))("the %s state fits, is unticked, and works by keyboard", async (name) => {
    const c = TURN_ON[name]!;
    const html = renderToStaticMarkup(createElement("main", { className: "np", style: { padding: "0 16px" } }, createElement(GbpPermissionOnSection, { view: { on: (["profile_info", "site_reviews"] as const).filter((p) => !c.off.includes(p)), off: c.off.map(words) }, onAction: noop, on: c.on })));
    writeFileSync(join(OUT, `${name}.html`), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${name}</title><style>body{margin:0}${PRODUCT_SURFACE_CSS}</style></head><body>${html}</body></html>`, "utf8");
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => ({
      text: document.body.textContent ?? "",
      h2: Array.from(document.querySelectorAll("h2")).map((h) => h.textContent),
      named: document.getElementById(document.querySelector("section")!.getAttribute("aria-labelledby")!)?.textContent,
      buttons: Array.from(document.querySelectorAll("button")).map((b) => b.textContent),
      clipped: Array.from(document.querySelectorAll("button")).filter((b) => b.scrollWidth > b.clientWidth || b.getBoundingClientRect().right > window.innerWidth).length,
      docOver: document.documentElement.scrollWidth - window.innerWidth,
      short: Array.from(document.querySelectorAll("button")).filter((b) => b.getBoundingClientRect().height < 44).length,
      ticked: document.querySelectorAll("input[type=checkbox]:checked").length,
      // A form with its box unticked cannot be submitted by the browser.
      validUnticked: Array.from(document.querySelectorAll("form")).filter((f) => f.checkValidity()).length,
    }));
    for (const p of c.off) expect(r.text).toContain(GBP_CONSENT_WORDING[p]);
    expect(r.h2).toEqual([PERMISSION_ON_HEADING]);
    expect(r.named).toBe(PERMISSION_ON_HEADING);
    expect(r.buttons).toEqual(c.off.map((p) => PERMISSION_ON_BUTTON[p]));
    expect(r.clipped, "button labels that do not fit").toBe(0);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.short).toBe(0);
    expect(r.ticked).toBe(0);
    expect(r.validUnticked).toBe(0);
    for (let i = 0; i < c.buttons; i++) {
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).type)).toBe("checkbox");
      expect(await page.evaluate(() => getComputedStyle(document.activeElement!).outlineStyle)).not.toBe("none");
      await page.keyboard.press("Space");
      expect(await page.evaluate(() => (document.activeElement as HTMLInputElement).checked)).toBe(true);
      expect(await page.evaluate(() => document.activeElement!.closest("form")!.checkValidity())).toBe(true);
      if (name === "turn-on" && i === 0) await page.screenshot({ path: join(OUT, `turn-on-focus-${width}.png`), fullPage: true });
      await page.keyboard.press("Tab");
      expect(await page.evaluate(() => ({ tag: document.activeElement!.tagName, outline: getComputedStyle(document.activeElement!).outlineStyle }))).toEqual({ tag: "BUTTON", outline: "solid" });
    }
  });
});
