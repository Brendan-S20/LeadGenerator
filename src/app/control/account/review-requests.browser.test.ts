import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { OwnerReviewView, ReviewCustomerStatus, ReviewCustomerView } from "@/app/_lib/review-requests/store";
import { NO_PLACE_ID_LINE, UNAVAILABLE_LINE } from "@/app/_lib/review-requests/copy";
import { REVIEW_CSS, reviewMessage, ReviewRequestsSection, type ReviewMessage } from "./review-requests";

/**
 * Issue #65, "approval: visual": the owner's review-requests section in
 * /account, every state it can draw, at a phone (390) and a desktop (1280)
 * width. Every person, address and link here is made up. The section is dark
 * behind REVIEW_REQUESTS_ENABLED, so this renders the component directly and
 * writes the screenshots Brendan reviews to out/screenshots/review-requests.
 * Per state it asserts: the page does not scroll sideways, nothing inside the
 * card sticks out of it, every button, text box and checkbox row is at least
 * 44 px tall, and the state's words are on the page. /account adds REVIEW_CSS
 * itself (page.tsx), so the test document does too.
 */

const OUT = join(process.cwd(), "out/screenshots/review-requests");
const WIDTHS = [390, 1280] as const;
const noop = async (): Promise<void> => {};
const T = "America/Detroit";
const SENT = "2026-10-01T15:00:00.000Z";
const REMINDED = "2026-10-08T16:00:00.000Z";

const LONG_NAME = "Bartholomew-Alexander-Montgomery-Featherstonehaugh-Wolfeschlegelstein-Smith80";
const LONG_EMAIL = `${"long.address.part".repeat(3)}@${"a-very-long-subdomain-label.".repeat(3)}example.com`;
const customer = (id: string, status: ReviewCustomerStatus, over: Partial<ReviewCustomerView> = {}): ReviewCustomerView => ({
  id,
  name: `Pat Example ${id}`,
  email: `pat.${id}@example.com`,
  addedAt: SENT,
  status,
  removable: false,
  reminderCancelable: false,
  ...over,
});

const ALL_STATUSES: readonly ReviewCustomerView[] = [
  customer("waiting", { kind: "waiting" }, { removable: true }),
  customer("sending", { kind: "sending" }),
  customer("sent", { kind: "sent", sentAt: SENT, reminderDue: REMINDED }, { reminderCancelable: true }),
  customer("canceled", { kind: "reminder_canceled", sentAt: SENT }),
  customer("reminded", { kind: "reminded", sentAt: SENT, remindedAt: REMINDED }),
  customer("notsent", { kind: "reminder_not_sent", sentAt: SENT }),
  customer("expired", { kind: "expired" }),
  customer("failed", { kind: "failed" }),
  customer("unsub", { kind: "unsubscribed" }),
  customer("s1", { kind: "stopped", reason: "unsubscribe", sentAt: SENT, remindedAt: null }),
  customer("s2", { kind: "stopped", reason: "hard_bounce", sentAt: SENT, remindedAt: null }),
  customer("s3", { kind: "stopped", reason: "complaint", sentAt: SENT, remindedAt: REMINDED }),
  customer("s4", { kind: "stopped", reason: "operator", sentAt: null, remindedAt: null }),
];

const LONG_ROWS: readonly ReviewCustomerView[] = [
  customer("l1", { kind: "stopped", reason: "complaint", sentAt: SENT, remindedAt: REMINDED }, { name: LONG_NAME, email: LONG_EMAIL }),
  customer("l2", { kind: "stopped", reason: "hard_bounce", sentAt: SENT, remindedAt: null }, { name: "Mary Elizabeth Johnson-Van Der Berg the Third of Eastbrook, Owner of the Corner Bakery", email: LONG_EMAIL }),
  customer("l3", { kind: "sent", sentAt: SENT, reminderDue: REMINDED }, { name: LONG_NAME, email: LONG_EMAIL, reminderCancelable: true }),
  customer("l4", { kind: "waiting" }, { name: LONG_NAME, email: LONG_EMAIL, removable: true }),
];

const REVIEW_URL = `https://search.google.com/local/writereview?placeid=${"ChIJ".repeat(20)}`;
const ready = (customers: readonly ReviewCustomerView[], reviewUrl: string | null = REVIEW_URL): OwnerReviewView => ({ kind: "ready", reviewUrl, customers, max: 500 });

const VIEWS: Readonly<Record<string, { view: OwnerReviewView; message?: ReviewMessage; expect: string }>> = {
  "every-status": { view: ready(ALL_STATUSES), expect: "No more email will go to this address." },
  "long-name-and-email": { view: ready(LONG_ROWS), expect: "Marked as spam, stopped." },
  "added-message": { view: ready(ALL_STATUSES.slice(0, 2)), message: reviewMessage({ reviews: "added", r_added: "3", r_dup: "2" }), expect: "3 customers added." },
  "error-message": { view: ready([]), message: reviewMessage({ reviews: "lines", r_lines: "2,5,9" }), expect: "Check lines 2, 5, 9." },
  "empty-no-listing": { view: ready([], null), expect: NO_PLACE_ID_LINE },
  unavailable: { view: { kind: "unavailable" }, expect: UNAVAILABLE_LINE },
  error: { view: { kind: "error" }, expect: "We couldn't load your customer list just now." },
};

function document_(name: string): string {
  const { view, message } = VIEWS[name]!;
  const html = renderToStaticMarkup(
    createElement("div", { className: "np" }, createElement(ReviewRequestsSection, { view, message, addAction: noop, uploadAction: noop, removeAction: noop, cancelReminderAction: noop, timeZone: T })),
  );
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Reviews ${name}</title><style>${PRODUCT_SURFACE_CSS}</style><style>${REVIEW_CSS}</style></head><body>${html}</body></html>`;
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

describe.each(WIDTHS)("review requests at %i px", (width) => {
  it.each(Object.keys(VIEWS))("the %s state fits, with tappable controls", async (name) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => {
      const section = document.querySelector("section#reviews")!;
      const card = section.getBoundingClientRect();
      const over = (el: Element) => Math.round((el.getBoundingClientRect().right - card.right) * 10) / 10;
      const visible = Array.from(section.querySelectorAll("*")).filter((el) => el.getClientRects().length > 0);
      const controls = Array.from(section.querySelectorAll<HTMLElement>("button, input[type=text], input[type=email], input[type=file], a.np-btn"));
      const checks = Array.from(section.querySelectorAll<HTMLElement>("input[type=checkbox]")).map((c) => c.closest("label") as HTMLElement);
      const name_ = (c: HTMLElement) => `${c.tagName} ${(c.getAttribute("aria-label") ?? c.textContent ?? "").trim().slice(0, 40) || c.getAttribute("name")}`;
      return {
        text: section.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        worstOver: Math.max(0, ...visible.map(over)),
        short: [...controls, ...checks].filter((c) => c.getBoundingClientRect().height < 44).map(name_),
        controls: controls.length,
      };
    });
    expect(r.text, "the state's words are on the page").toContain(VIEWS[name]!.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.worstOver, "an element sticks out of the card (px)").toBeLessThanOrEqual(0.5);
    expect(r.short, "controls under 44 px tall").toEqual([]);
    if (name === "every-status") expect(r.controls).toBe(7);
  });
});
