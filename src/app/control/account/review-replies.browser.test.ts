import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { OwnerReplyItem, OwnerReplyView } from "@/app/_lib/review-replies/owner";
import { REPLY_CONSENT_WORDING, REPLY_ERROR_LINE, REPLY_MESSAGES } from "@/app/_lib/review-replies/copy";
import { ReviewRepliesSection } from "./review-replies";

/**
 * Issue #69, "approval: visual": the owner's review replies section, every
 * state it can draw, at a phone (390) and a desktop (1280) width. All people,
 * reviews and replies here are made up. The section is dark behind
 * REVIEW_REPLIES_LIVE, so this renders the component directly, as the portal
 * browser tests do, and writes the screenshots Brendan reviews to
 * out/screenshots/review-replies. Per state it asserts: the page does not
 * scroll sideways, nothing inside the card sticks out of it, every button and
 * the reply box are at least 44 px tall, and the words are on the page.
 */

const OUT = join(process.cwd(), "out/screenshots/review-replies");
const WIDTHS = [390, 1280] as const;
const noop = async (): Promise<void> => {};
const T = "America/Detroit";

const item = (over: Partial<OwnerReplyItem>): OwnerReplyItem => ({
  reviewId: "rev-1",
  reviewer: "Pat Example",
  rating: 5,
  comment: "Quick, clean and fair. They showed up on time and explained everything.",
  seen: "seen-version",
  reviewedAt: "2026-11-14T15:00:00.000Z",
  text: "Thank you, Pat. We're glad the visit went smoothly.",
  status: "drafted",
  source: "template",
  ownerEdited: false,
  violations: [],
  approvedAt: null,
  publishedAt: null,
  ...over,
});

const LONG_WORD = "A".repeat(90);
const VIEWS: Readonly<Record<string, { view: OwnerReplyView; message?: { tone: "ok" | "error"; line: string }; expect: string }>> = {
  ready: {
    view: {
      kind: "ready",
      pending: [
        item({ reviewId: "rev-1" }),
        item({ reviewId: "rev-2", reviewer: "Sam Long-Name-Example-Of-A-Very-Long-Reviewer-Name", rating: 2, comment: `${LONG_WORD} the long unbroken word above must wrap.`, text: "We're sorry it went this way, Sam. Please call the office so we can listen.", violations: [{ rule: "promise", match: "refund" }, { rule: "dash", match: "-" }] as OwnerReplyItem["violations"] }),
        item({ reviewId: "rev-3", reviewer: "Alex Example", comment: "", status: "approved", approvedAt: "2026-11-15T15:00:00.000Z" }),
      ],
      done: [item({ reviewId: "rev-4", reviewer: "Jo Example", status: "published", publishedAt: "2026-11-10T15:00:00.000Z" }), item({ reviewId: "rev-5", reviewer: "Lee Example", status: "rejected" })],
    },
    message: REPLY_MESSAGES.post_failed,
    expect: "Approve",
  },
  empty: { view: { kind: "ready", pending: [], done: [] }, expect: "No reviews are waiting for a reply." },
  off: { view: { kind: "off", wording: REPLY_CONSENT_WORDING }, expect: "Turn on drafted replies" },
  unavailable: { view: { kind: "unavailable", consentOn: true }, expect: "Command plan" },
  health: { view: { kind: "health", consentOn: false }, expect: "health practices" },
  not_connected: { view: { kind: "not_connected" }, expect: "manager access" },
  error: { view: { kind: "error" }, expect: REPLY_ERROR_LINE },
};

function document_(name: string): string {
  const { view, message } = VIEWS[name]!;
  const html = renderToStaticMarkup(
    createElement("div", { className: "np" }, createElement(ReviewRepliesSection, { view, message, saveAction: noop, approveAction: noop, skipAction: noop, turnOnAction: noop, turnOffAction: noop, timeZone: T })),
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Replies ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body>${html}</body></html>`;
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const name of Object.keys(VIEWS)) writeFileSync(join(OUT, `${name}.html`), document_(name), "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each(WIDTHS)("review replies at %i px", (width) => {
  it.each(Object.keys(VIEWS))("the %s state fits, with tappable controls", async (name) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => {
      const card = document.querySelector("section#replies")!.getBoundingClientRect();
      const over = (el: Element) => Math.round((el.getBoundingClientRect().right - card.right) * 10) / 10;
      const visible = Array.from(document.querySelectorAll("#replies *")).filter((el) => el.getClientRects().length > 0);
      const controls = Array.from(document.querySelectorAll<HTMLElement>("#replies button, #replies textarea"));
      return {
        text: document.querySelector("section#replies")!.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        worstOver: Math.max(0, ...visible.map(over)),
        short: controls.filter((c) => c.getBoundingClientRect().height < 44).map((c) => `${c.tagName} ${(c.textContent ?? "").trim() || c.getAttribute("name")}`),
        controls: controls.length,
      };
    });
    expect(r.text, "the state's words are on the page").toContain(VIEWS[name]!.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.worstOver, "an element sticks out of the card (px)").toBeLessThanOrEqual(0.5);
    expect(r.short, "controls under 44 px tall").toEqual([]);
    if (name === "ready") expect(r.controls).toBeGreaterThan(6);
  });
});
