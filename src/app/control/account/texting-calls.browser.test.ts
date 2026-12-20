import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { OwnerCallView } from "@/app/_lib/call-tracking/owner";
import type { OwnerAlertsView } from "@/app/_lib/growth-sms/owner";
import type { OwnerSmsView } from "@/app/_lib/sms/owner";
import { OWNER_MESSAGES as CALL_MESSAGES } from "@/app/_lib/call-tracking/copy";
import { ALERT_MESSAGES } from "@/app/_lib/growth-sms/copy";
import { OWNER_MESSAGES as SMS_MESSAGES, REGISTRATION_LABELS } from "@/app/_lib/sms/copy";
import type { CallRow, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { OwnerAlertSetting } from "@/lib/providers/db/growth-sms";
import type { SmsAccountRow, SmsMessageRow } from "@/lib/providers/db/sms";
import { ACCOUNT_CSS } from "./view";
import { CallTrackingSection, callTrackingMessage } from "./call-tracking";
import { OwnerAlertsSection, ownerAlertsMessage } from "./owner-alerts";
import { SmsSection, smsMessage } from "./sms";

/**
 * Issues #11, #12 and #68, "approval: visual": the owner's call tracking and
 * call log, text alerts, and texting sections in /account, every state each
 * one can draw, at a phone (390) and a desktop (1280) width. They are dark
 * behind CALL_TRACKING_LIVE, GROWTH_SMS_ALERTS_LIVE and SMS_TEXT_BACK_LIVE, so
 * this renders the components directly. Every number, name and message here
 * is made up, and nothing is sent. Each section inlines its own styles, and
 * /account adds ACCOUNT_CSS, so the test document carries both. Screenshots
 * go to out/screenshots/texting-calls. Per state it asserts: the page does
 * not scroll sideways, nothing inside the card sticks out of it (the call log
 * table scrolls inside its own box, so only that box has to fit), every
 * button, field, link button and checkbox or radio row is at least 44 px
 * tall, and the state's words are on the page.
 */

const OUT = join(process.cwd(), "out/screenshots/texting-calls");
const WIDTHS = [390, 1280] as const;
const noop = async (): Promise<void> => {};
const T = "America/Detroit";
const AT = "2026-11-14T15:00:00.000Z";

interface Case {
  readonly id: string;
  readonly render: () => ReactElement;
  readonly expect: string;
  readonly minControls?: number;
  /** Call log cells that must be on the page and fully visible. */
  readonly logCells?: number;
}

// ---- call tracking and the call log (#11, #68) ----
const number = (over: Partial<TrackingNumberRow> = {}): TrackingNumberRow => ({
  id: "n1",
  slug: "demo",
  source: "site",
  e164: "+15555550100",
  providerSid: "PN1",
  providerAccount: "AC1",
  forwardTo: "+15555550111",
  callerIdMode: "caller",
  recordingEnabled: false,
  recordingGrantId: null,
  provisionedAt: AT,
  releasedAt: null,
  ...over,
});
const call = (i: number, over: Partial<CallRow> = {}): CallRow => ({
  id: `c${i}`,
  slug: "demo",
  trackingNumberId: "n1",
  providerCallSid: `CA${i}`,
  source: i % 2 ? "site" : "gbp",
  caller: `+1555555${String(1000 + i)}`,
  startedAt: `2026-11-${String(10 + (i % 15)).padStart(2, "0")}T15:0${i % 10}:00.000Z`,
  durationSeconds: i % 3 === 0 ? null : 65 + i * 7,
  dialStatus: null,
  answeredBy: null,
  status: (["answered", "missed", "voicemail", "in_progress"] as const)[i % 4]!,
  recorded: false,
  ...over,
});
const CALLS: readonly CallRow[] = [...Array.from({ length: 12 }, (_, i) => call(i + 1)), call(13, { caller: null })];
const ready = (over: Partial<Extract<OwnerCallView, { kind: "ready" }>> = {}): OwnerCallView => ({
  kind: "ready",
  number: number(),
  statement: "I understand that recording calls needs the agreement of everyone on the call, and that I must tell callers.",
  notice: "This call may be recorded.",
  grant: null,
  calls: CALLS,
  totalInRange: CALLS.length,
  filter: { from: null, to: null, source: null },
  ...over,
});
const calls = (view: OwnerCallView, code?: string): ReactElement =>
  createElement(CallTrackingSection, { view, timeZone: T, provisionAction: noop, callerIdAction: noop, recordingOnAction: noop, recordingOffAction: noop, message: callTrackingMessage(code) });

// ---- text alerts (#68) ----
const setting = (over: Partial<OwnerAlertSetting> = {}): OwnerAlertSetting => ({
  slug: "demo",
  mobile: "+15555550122",
  enabled: true,
  consentGrantId: "g1",
  consentVersion: "a".repeat(64),
  consentIp: null,
  consentedAt: AT,
  stoppedAt: null,
  stopVia: null,
  ...over,
});
const STATEMENT =
  "I agree to receive text message alerts from CustomerReady at this number about my business: missed calls, new texts and new requests. Message and data rates may apply. Reply STOP to stop. Reply HELP for help.";
const alertsReady = (over: Partial<Extract<OwnerAlertsView, { kind: "ready" }>> = {}): OwnerAlertsView => ({
  kind: "ready",
  setting: null,
  statement: STATEMENT,
  platformReady: true,
  growthNumber: null,
  ...over,
});
const alerts = (view: OwnerAlertsView, code?: string): ReactElement =>
  createElement(OwnerAlertsSection, { view, timeZone: T, onAction: noop, offAction: noop, numberAction: noop, message: ownerAlertsMessage(code) });

// ---- texting (#12, #68) ----
const account = (over: Partial<SmsAccountRow> = {}): SmsAccountRow => ({
  slug: "demo",
  subaccountSid: "AC2",
  registrationStatus: "approved",
  rejectionReason: null,
  rejectionFault: null,
  textBackTemplate: "Hi, this is Example Plumbing. Sorry we missed your call. How can we help? Reply STOP to opt out.",
  templateApprovedAt: AT,
  createdAt: AT,
  updatedAt: AT,
  closedAt: null,
  ...over,
});
const LONG_WORD = "W".repeat(110);
const msg = (id: string, direction: "inbound" | "outbound", body: string): SmsMessageRow => ({
  id,
  slug: "demo",
  direction,
  kind: direction === "inbound" ? "inbound" : "reply",
  counterpart: "+15555550133",
  businessNumber: "+15555550100",
  body,
  segments: 1,
  providerSid: null,
  at: AT,
}) as SmsMessageRow;
const THREADS = [
  {
    counterpart: "+15555550133",
    lastAt: AT,
    optedOut: false,
    messages: [msg("m1", "inbound", "Hi, can someone come look at a leaking sink this week?"), msg("m2", "outbound", "Yes. Tomorrow at 2 PM works. Reply here if that is not good."), msg("m3", "inbound", `Thanks ${LONG_WORD} see you then`)],
  },
  { counterpart: "+15555550144", lastAt: AT, optedOut: true, messages: [msg("m4", "inbound", "STOP")].map((m) => ({ ...m, counterpart: "+15555550144" })) as SmsMessageRow[] },
];
const smsReady = (over: Partial<Extract<OwnerSmsView, { kind: "ready" }>> = {}): OwnerSmsView => ({
  kind: "ready",
  account: account(),
  hasNumber: true,
  threads: [],
  suggested: "Hi, this is Example Plumbing. Sorry we missed your call. How can we help? Reply STOP to opt out.",
  usage: { texts: 412, textsIncluded: 500, callMinutes: 1234, minutesIncluded: 1500 },
  notices: [],
  ...over,
});
const sms = (view: OwnerSmsView, code?: string): ReactElement =>
  createElement(SmsSection, { view, timeZone: T, replyAction: noop, templateAction: noop, templateOffAction: noop, message: smsMessage(code) });

const CASES: readonly Case[] = [
  { id: "calls-error", render: () => calls({ kind: "error" }), expect: "We couldn't load this just now." },
  { id: "calls-none-with-phone", render: () => calls({ kind: "none", phoneOnRecord: true }), expect: "Get my tracking number", minControls: 1 },
  { id: "calls-none-no-phone", render: () => calls({ kind: "none", phoneOnRecord: false }), expect: CALL_MESSAGES.no_phone! },
  { id: "calls-ready-log", render: () => calls(ready()), expect: "Missed", minControls: 3, logCells: 65 },
  { id: "calls-ready-empty-log", render: () => calls(ready({ calls: [], totalInRange: 0 })), expect: "No calls" },
  { id: "calls-ready-truncated", render: () => calls(ready({ totalInRange: 900 })), expect: "CSV", logCells: 65 },
  { id: "calls-recording-on", render: () => calls(ready({ number: number({ recordingEnabled: true, callerIdMode: "tracking" }) })), expect: "This call may be recorded.", logCells: 65 },
  { id: "calls-ready-notice", render: () => calls(ready(), "provisioned"), expect: CALL_MESSAGES.provisioned!, logCells: 65 },
  { id: "calls-error-message", render: () => calls({ kind: "none", phoneOnRecord: true }, "no_number"), expect: CALL_MESSAGES.no_number! },
  { id: "alerts-error", render: () => alerts({ kind: "error" }), expect: "We couldn't load this just now." },
  { id: "alerts-off", render: () => alerts(alertsReady()), expect: "Turn on text alerts", minControls: 3 },
  { id: "alerts-stopped-by-text", render: () => alerts(alertsReady({ setting: setting({ enabled: false, stopVia: "sms_stop", consentGrantId: null }) })), expect: "You replied STOP" },
  { id: "alerts-on", render: () => alerts(alertsReady({ setting: setting() })), expect: "On since" },
  { id: "alerts-on-pending", render: () => alerts(alertsReady({ setting: setting(), platformReady: false })), expect: "Alerts start once" },
  { id: "alerts-growth-no-number", render: () => alerts(alertsReady({ growthNumber: { number: null, phoneOnRecord: true } })), expect: "tracking number", minControls: 4 },
  { id: "alerts-growth-no-phone", render: () => alerts(alertsReady({ growthNumber: { number: null, phoneOnRecord: false } })), expect: ALERT_MESSAGES.no_phone! },
  { id: "alerts-growth-number", render: () => alerts(alertsReady({ growthNumber: { number: number(), phoneOnRecord: true }, setting: setting() })), expect: "(555) 555-0100" },
  { id: "alerts-on-message", render: () => alerts(alertsReady({ setting: setting() }), "on"), expect: ALERT_MESSAGES.on! },
  { id: "alerts-error-message", render: () => alerts(alertsReady(), "mobile"), expect: ALERT_MESSAGES.mobile! },
  { id: "sms-error", render: () => sms({ kind: "error" }), expect: "We couldn't load this just now." },
  { id: "sms-not-started", render: () => sms(smsReady({ account: null, hasNumber: false })), expect: SMS_MESSAGES.no_number! },
  { id: "sms-approved-empty-inbox", render: () => sms(smsReady()), expect: "No texts yet.", minControls: 2 },
  { id: "sms-no-template", render: () => sms(smsReady({ account: account({ textBackTemplate: null }) })), expect: "Save this text" },
  { id: "sms-inbox-threads", render: () => sms(smsReady({ threads: THREADS as never })), expect: SMS_MESSAGES.suppressed!, minControls: 3 },
  { id: "sms-usage-notices", render: () => sms(smsReady({ notices: [{ id: "u1", slug: "demo", resource: "texts", kind: "owner_80", key: "2026-11-01", count: 412, baseline: 500, at: AT }] as never })), expect: "412" },
  { id: "sms-sent-message", render: () => sms(smsReady(), "template_saved"), expect: SMS_MESSAGES.template_saved! },
  { id: "sms-error-message", render: () => sms(smsReady(), "quiet_hours"), expect: SMS_MESSAGES.quiet_hours! },
  ...(Object.keys(REGISTRATION_LABELS).filter((s) => s !== "approved" && s !== "closed") as Array<keyof typeof REGISTRATION_LABELS>).map(
    (status): Case => ({ id: `sms-registration-${status}`, render: () => sms(smsReady({ account: account({ registrationStatus: status as never, textBackTemplate: null }) })), expect: REGISTRATION_LABELS[status]! }),
  ),
  { id: "sms-closed", render: () => sms(smsReady({ account: account({ registrationStatus: "closed", closedAt: AT }) })), expect: REGISTRATION_LABELS.closed! },
];

const SELECTORS: Readonly<Record<string, string>> = { calls: "section#calls", alerts: "section#alerts", sms: "section#texts" };
const sectionOf = (c: Case): string => SELECTORS[c.id.split("-")[0]!]!;

function document_(c: Case): string {
  const html = renderToStaticMarkup(createElement("div", { className: "np" }, c.render()));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${c.id}</title><style>${PRODUCT_SURFACE_CSS}</style><style>${ACCOUNT_CSS}</style></head><body>${html}</body></html>`;
}

let browser: Browser;
let page: Page;

beforeAll(async () => {
  mkdirSync(OUT, { recursive: true });
  for (const c of CASES) writeFileSync(join(OUT, `${c.id}.html`), document_(c), "utf8");
  const explicit = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
  browser = existsSync(explicit) ? await chromium.launch({ executablePath: explicit }) : await chromium.launch();
  page = await (await browser.newContext({ deviceScaleFactor: 1 })).newPage();
}, 60_000);

afterAll(async () => {
  await browser?.close();
});

describe.each(WIDTHS)("calls, text alerts and texting at %i px", (width) => {
  it.each(CASES.map((c) => c.id))("the %s state fits, with tappable controls", async (id) => {
    const c = CASES.find((x) => x.id === id)!;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${id}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${id}-${width}.png`), fullPage: true });
    const r = await page.evaluate((sel) => {
      const section = document.querySelector(sel)!;
      const card = section.getBoundingClientRect();
      const over = (el: Element) => Math.round((el.getBoundingClientRect().right - card.right) * 10) / 10;
      // The call log table scrolls inside .calls-table-wrap on purpose: the wrap must fit, what is inside it may not.
      const visible = Array.from(section.querySelectorAll("*")).filter((el) => el.getClientRects().length > 0 && !el.closest(".calls-table-wrap table"));
      const controls = Array.from(section.querySelectorAll<HTMLElement>("button, a.np-btn, input:not([type=checkbox]):not([type=radio]):not([type=hidden]), select, textarea"));
      const rows = Array.from(section.querySelectorAll<HTMLElement>("input[type=checkbox], input[type=radio]")).map((i) => i.closest("label") as HTMLElement);
      const label = (e: HTMLElement) => `${e.tagName} ${(e.getAttribute("name") ?? e.textContent ?? "").trim().slice(0, 40)}`;
      return {
        text: section.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        worstOver: Math.max(0, ...visible.map(over)),
        short: [...controls, ...rows].filter((e) => e.getBoundingClientRect().height < 44).map(label),
        controls: controls.length + rows.length,
        cells: (() => {
          const wrap = section.querySelector<HTMLElement>(".calls-table-wrap");
          if (!wrap) return { count: 0, wrapScroll: 0, clipped: [] as string[] };
          const box = wrap.getBoundingClientRect();
          const cells = Array.from(wrap.querySelectorAll<HTMLElement>("td")).filter((td) => td.getClientRects().length > 0);
          const clipped = cells
            .filter((td) => {
              const r = td.getBoundingClientRect();
              return r.left < box.left - 0.5 || r.right > box.right + 0.5 || td.scrollWidth > td.clientWidth + 1;
            })
            .map((td) => (td.textContent ?? "").trim().slice(0, 40));
          return { count: cells.length, wrapScroll: wrap.scrollWidth - wrap.clientWidth, clipped };
        })(),
      };
    }, sectionOf(c));
    expect(r.text, "the state's words are on the page").toContain(c.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.worstOver, "an element sticks out of the card (px)").toBeLessThanOrEqual(0.5);
    expect(r.short, "controls under 44 px tall").toEqual([]);
    // Every call log cell shows its whole text: nothing clipped, nothing past the box, and nothing hidden to the right of it.
    expect(r.cells.clipped, "call log cells clipped or off the box").toEqual([]);
    expect(r.cells.wrapScroll, "call log box scrolls sideways (px)").toBeLessThanOrEqual(0);
    if (c.logCells) expect(r.cells.count, "call log cells checked").toBeGreaterThanOrEqual(c.logCells);
    if (c.logCells) {
      // Stacked or not, the log stays a table to a screen reader: the roles are explicit, and the accessibility tree keeps them.
      const roles = await page.evaluate(() => {
        const t = document.querySelector(".calls-table")!;
        const names = (sel: string) => Array.from(t.querySelectorAll(sel)).map((e) => e.getAttribute("role"));
        return { table: t.getAttribute("role"), rowgroups: names("thead, tbody"), rows: [...new Set(names("tr"))], heads: names("th"), cells: [...new Set(names("td"))], display: getComputedStyle(t).display };
      });
      expect(roles.table).toBe("table");
      expect(roles.rowgroups).toEqual(["rowgroup", "rowgroup"]);
      expect(roles.rows).toEqual(["row"]);
      expect(roles.heads).toEqual(Array(5).fill("columnheader"));
      expect(roles.cells).toEqual(["cell"]);
      if (width <= 560) expect(roles.display, "stacked at phone width").toBe("block");
      const tree = await page.locator(".calls-table").ariaSnapshot();
      for (const role of ["table", "rowgroup", "row", "columnheader", "cell"]) expect(tree, `accessibility tree has ${role}`).toContain(`- ${role}`);
    }
    if (c.minControls) expect(r.controls).toBeGreaterThanOrEqual(c.minControls);
  });
});
