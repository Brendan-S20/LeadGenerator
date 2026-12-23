import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { ManagerDeclineReason } from "@/app/_lib/gbp/store";
import type { OwnerManagerStatus } from "@/app/_lib/gbp/manager-copy";
import { MANAGER_DECLINED_LINE, MANAGER_HELD_LINE, MANAGER_MESSAGES, MANAGER_STATUS_LINE, MANAGER_UNACCEPTED_LINE, MANAGER_UNAVAILABLE_LINE } from "@/app/_lib/gbp/manager-copy";
import { PROFILE_SYNC_BUTTON, PROFILE_SYNC_MATCHES, PROFILE_SYNC_MOVED, type OwnerProfileSyncView } from "@/app/_lib/gbp/profile-panel";
import type { OwnerManagerView } from "@/app/_lib/gbp/views";
import { gbpMessage, GbpManagerSection } from "./gbp-manager";
import { GbpProfileSyncSection } from "./gbp-profile-sync";

/**
 * Issue #64, "approval: visual": the owner's Google profile panels in
 * /account, every state each one can draw, at a phone (390) and a desktop
 * (1280) width: the proposed-changes panel (matches, preview, preview after a
 * change) and the manager panel (unavailable, every invitation status, every
 * decline reason, location 2, the notice lines). The panels are dark behind
 * GBP_ENABLED, so this renders the components directly and writes the
 * screenshots Brendan reviews to out/screenshots/gbp. All names, addresses
 * and hours here are made up. Per state it asserts: the page does not scroll
 * sideways, nothing inside the card sticks out of it, every button, link
 * button and checkbox row is at least 44 px tall, and the words are on the
 * page.
 */

const OUT = join(process.cwd(), "out/screenshots/gbp");
const WIDTHS = [390, 1280] as const;
const noop = async (): Promise<void> => {};
const PLAN = "a".repeat(64);
const LONG_EMAIL = "customerready-manager-invites-for-a-very-long-tenant-name@invites.example.com";
const LONG_HOURS = "Monday to Friday 7:00 AM to 6:00 PM, Saturday 8:00 AM to 2:00 PM, closed Sunday and on public holidays, emergency calls answered all night";

interface Case {
  readonly selector: string;
  readonly render: () => ReactElement;
  readonly expect: string;
}

const manager = (view: OwnerManagerView | null, location: 1 | 2 = 1, code?: string): ReactElement =>
  createElement(GbpManagerSection, { view, sentAction: noop, removeAction: noop, message: gbpMessage(code), location });
const mgrReady = (status: OwnerManagerStatus, declineReason: ManagerDeclineReason | null = null): OwnerManagerView => ({
  kind: "ready",
  status,
  inviteEmail: LONG_EMAIL,
  declineReason,
  since: null,
  canConnect: true,
});
const sync = (view: OwnerProfileSyncView): ReactElement => createElement(GbpProfileSyncSection, { view, approveAction: noop });

const CASES: Record<string, Case> = {
  "sync-matches": { selector: "#gbp-sync", render: () => sync({ kind: "matches" }), expect: PROFILE_SYNC_MATCHES },
  "sync-preview": {
    selector: "#gbp-sync",
    render: () =>
      sync({
        kind: "preview",
        planId: PLAN,
        connectionId: "c1",
        moved: false,
        changes: [
          { field: "phone", label: "Phone", after: "(555) 010-0123" },
          { field: "hours", label: "Hours", after: LONG_HOURS },
          { field: "websiteUri", label: "Website", after: `https://www.${"a-long-business-name-".repeat(4)}example.com/` },
        ] as never,
      }),
    expect: PROFILE_SYNC_BUTTON,
  },
  "sync-moved": {
    selector: "#gbp-sync",
    render: () => sync({ kind: "preview", planId: PLAN, connectionId: "c1", moved: true, changes: [{ field: "phone", label: "Phone", after: "(555) 010-0123" }] as never }),
    expect: PROFILE_SYNC_MOVED,
  },
  "manager-unavailable": { selector: "#gbp", render: () => manager({ kind: "unavailable" }), expect: MANAGER_UNAVAILABLE_LINE },
  "manager-not-started": { selector: "#gbp", render: () => manager(mgrReady("not_started")), expect: "I sent the invitation" },
  "manager-invited": { selector: "#gbp", render: () => manager(mgrReady("invited")), expect: MANAGER_STATUS_LINE.invited },
  "manager-pending": { selector: "#gbp", render: () => manager(mgrReady("pending")), expect: MANAGER_STATUS_LINE.pending },
  "manager-accepted": { selector: "#gbp", render: () => manager(mgrReady("accepted")), expect: MANAGER_STATUS_LINE.accepted },
  "manager-removing": { selector: "#gbp", render: () => manager(mgrReady("removing")), expect: MANAGER_STATUS_LINE.removing },
  "manager-removed": { selector: "#gbp", render: () => manager(mgrReady("removed")), expect: MANAGER_STATUS_LINE.removed },
  "manager-sent-message": { selector: "#gbp", render: () => manager(mgrReady("invited"), 1, "sent"), expect: MANAGER_MESSAGES.sent! },
  "manager-error-message": { selector: "#gbp", render: () => manager(mgrReady("invited"), 1, "other_pending"), expect: MANAGER_MESSAGES.other_pending! },
  "manager-held-invited": { selector: "#gbp", render: () => manager({ ...mgrReady("invited"), onHold: true } as OwnerManagerView), expect: MANAGER_HELD_LINE.invited },
  "manager-held-pending": { selector: "#gbp", render: () => manager({ ...mgrReady("pending"), onHold: true } as OwnerManagerView), expect: MANAGER_HELD_LINE.pending },
  "manager-plan-refused": { selector: "#gbp", render: () => manager({ kind: "hidden", planRefused: true }, 1, "plan"), expect: MANAGER_MESSAGES.plan! },
  "manager-cancelled": { selector: "#gbp", render: () => manager({ ...mgrReady("removed"), unaccepted: "cancelled" } as OwnerManagerView), expect: MANAGER_UNACCEPTED_LINE.cancelled },
  "manager-location-2": { selector: "#gbp-2", render: () => manager(mgrReady("not_started"), 2), expect: "Your second location on Google" },
};
for (const reason of Object.keys(MANAGER_DECLINED_LINE) as ManagerDeclineReason[]) {
  CASES[`manager-declined-${reason}`] = { selector: "#gbp", render: () => manager(mgrReady("declined", reason)), expect: MANAGER_DECLINED_LINE[reason] };
}

function document_(name: string): string {
  const html = renderToStaticMarkup(createElement("div", { className: "np" }, CASES[name]!.render()));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>GBP ${name}</title><style>${PRODUCT_SURFACE_CSS}</style></head><body>${html}</body></html>`;
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const name of Object.keys(CASES)) writeFileSync(join(OUT, `${name}.html`), document_(name), "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each(WIDTHS)("google profile panels at %i px", (width) => {
  it.each(Object.keys(CASES))("the %s state fits, with tappable controls", async (name) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${name}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${name}-${width}.png`), fullPage: true });
    const selector = CASES[name]!.selector;
    const r = await page.evaluate((sel) => {
      const section = document.querySelector(`section${sel}`)!;
      const card = section.getBoundingClientRect();
      const over = (el: Element) => Math.round((el.getBoundingClientRect().right - card.right) * 10) / 10;
      const visible = Array.from(section.querySelectorAll("*")).filter((el) => el.getClientRects().length > 0);
      const controls = Array.from(section.querySelectorAll<HTMLElement>("button, a.np-btn, a.np-btn-ghost"));
      const checks = Array.from(section.querySelectorAll<HTMLElement>("input[type=checkbox]")).map((c) => c.closest("label") as HTMLElement);
      const label = (c: HTMLElement) => `${c.tagName} ${(c.textContent ?? "").trim().slice(0, 40)}`;
      return {
        text: section.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        worstOver: Math.max(0, ...visible.map(over)),
        short: [...controls, ...checks].filter((c) => c.getBoundingClientRect().height < 44).map(label),
        controls: controls.length + checks.length,
      };
    }, selector);
    expect(r.text, "the state's words are on the page").toContain(CASES[name]!.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.worstOver, "an element sticks out of the card (px)").toBeLessThanOrEqual(0.5);
    expect(r.short, "controls under 44 px tall").toEqual([]);
    if (name === "manager-not-started") expect(r.controls).toBeGreaterThan(3);
    if (name === "sync-preview") expect(r.controls).toBe(1);
  });
});
