import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { chromium, type Browser, type Page } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PRODUCT_SURFACE_CSS } from "@/app/control/_components/product-surface";
import type { OpsManagerRow, OpsManagerView, OpsWriteRow } from "@/app/_lib/gbp/views";
import type { OpsCallView } from "@/app/_lib/call-tracking/ops";
import type { OpsSmsView, OpsSpikesView } from "@/app/_lib/sms/ops";
import type { CallActionRow, CallRow, RecordingGrant, TrackingNumberRow } from "@/lib/providers/db/call-tracking";
import type { SmsAccountRow, SmsMessageRow, UsageAlertRow } from "@/lib/providers/db/sms";
import { OPS_CSS } from "./_components/ops-surface";
import { STATUS_SUMMARY_CSS } from "./_components/status-summary";
import { OpsShell } from "./_components/shell";
import { SECTION_CSS } from "./prospects/[slug]/sections";
import { RECORD_CSS } from "./prospects/[slug]/record-view";
import { OpsCallTrackingSection } from "./prospects/[slug]/call-tracking-section";
import { OpsSmsSection } from "./prospects/[slug]/sms-section";
import { OpsSpikesSection } from "./businesses/command/spikes-section";
import { GbpManagerOps } from "./gbp/view";

/**
 * Issues #64, #11 and #12, "approval: visual": the operator screens behind
 * Growth and Command in /ops, every state each can draw, at a phone (390) and
 * a desktop (1280) width: the Business Profile manager and invitation page,
 * the call tracking and texting sections of a business record, and the
 * usage-spike list on the Command page. They are dark behind GBP_ENABLED,
 * CALL_TRACKING_LIVE and SMS_TEXT_BACK_LIVE, so this renders the components
 * directly inside the real shell with the styles /ops injects (OPS_CSS, and on
 * a business record SECTION_CSS, STATUS_SUMMARY_CSS and RECORD_CSS; each
 * section also inlines its own). Every slug, number and message is made up and
 * nothing is sent. Screenshots go to out/screenshots/ops-growth.
 *
 * Per state it asserts: the state's words are on the page, the page does not
 * scroll sideways, nothing sticks out of the page column (a table scrolls
 * inside its own box on purpose, so the box has to fit and its contents may
 * not), and every button, field and link button in the page content is at
 * least 44 px tall. These screens are read only, so most states have none. The
 * shell's own links (nav 40 px, Sign out 36 px) belong to #169 and are not
 * asserted here.
 */

const OUT = join(process.cwd(), "out/screenshots/ops-growth");
const WIDTHS = [390, 1280] as const;
const AT = "2026-11-14T15:00:00.000Z";
const T = "America/Detroit";
const LOGO = `data:image/webp;base64,${readFileSync(join(process.cwd(), "public/brand/customerready-lockup.webp")).toString("base64")}`;

interface Case {
  readonly id: string;
  readonly css: string;
  readonly render: () => ReactElement;
  readonly expect: string;
  /** Call log cells that must be on the page and fully visible. */
  readonly logCells?: number;
}

// ---- Business Profile managers (#64) ----
const invite = (over: Partial<OpsManagerRow> = {}): OpsManagerRow => ({
  tenantSlug: "woodward-plumbing",
  state: "accepted",
  invitedAt: new Date("2026-11-09T15:00:00Z"),
  googleInvitation: "accounts/1/invitations/i",
  locationId: "9876543210",
  acceptedAt: new Date("2026-11-10T15:00:00Z"),
  declineReason: null,
  removeRequestedAt: null,
  removalDueBy: null,
  removalOverdue: false,
  failure: null,
  failureAt: null,
  failureKind: null,
  ...over,
});
const LONG_SLUG = "brackwell-and-sons-heating-cooling-and-plumbing-of-greater-ann-arbor";
const ROWS: readonly OpsManagerRow[] = [
  invite({ tenantSlug: LONG_SLUG, state: "accepted", removeRequestedAt: new Date("2026-11-09T15:00:00Z"), removalDueBy: new Date("2026-11-18T00:00:00Z"), removalOverdue: true, failure: "remove_failed", failureAt: new Date("2026-11-12T15:00:00Z"), failureKind: "unavailable", locationId: "accounts/123456789012345678901234567890/locations/9876543210123456" }),
  invite({ tenantSlug: "dunmore-roofing", state: "pending", locationId: null, acceptedAt: null, failure: "location_unresolved", failureAt: new Date("2026-11-12T15:00:00Z"), failureKind: "not_found" }),
  invite({ tenantSlug: "elsing-electric", state: "declined", acceptedAt: null, declineReason: "location_not_accessible", failure: "decline_failed", failureAt: new Date("2026-11-12T15:00:00Z") }),
  invite({ tenantSlug: "galloway-lawn", state: "invited", acceptedAt: null, locationId: null, locationPosition: 2 }),
  invite({ tenantSlug: "harrowgate-pest", state: "removed", removeRequestedAt: new Date("2026-11-01T15:00:00Z"), removalDueBy: new Date("2026-11-12T00:00:00Z") }),
  invite({ tenantSlug: "ivy-lane-bakery", state: "accepted", failure: "accept_failed", failureAt: new Date("2026-11-12T15:00:00Z"), failureKind: "permission_denied" }),
];
const WRITES: readonly OpsWriteRow[] = [
  { tenantSlug: LONG_SLUG, performedAt: new Date(AT), what: "Hours, Phone number, Website, Business description, Service area, Categories", notifiedAt: new Date("2026-11-14T16:00:00Z"), noticeLate: false },
  { tenantSlug: "dunmore-roofing", performedAt: new Date(AT), what: "Profile update", notifiedAt: null, noticeLate: false },
  { tenantSlug: "elsing-electric", performedAt: new Date("2026-11-11T15:00:00Z"), what: "Hours", notifiedAt: null, noticeLate: true },
];
const rows = (over: Partial<Extract<OpsManagerView, { kind: "rows" }>> = {}): OpsManagerView => ({
  kind: "rows",
  rows: ROWS,
  counts: { invited: 1, pending: 1, accepted: 2, declined: 1, removed: 1 },
  failing: 4,
  overdue: 1,
  writes: WRITES,
  ...over,
});
const gbp = (view: OpsManagerView): ReactElement => createElement(GbpManagerOps, { view });

// ---- call tracking in a business record (#11) ----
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
const call = (i: number): CallRow => ({
  id: `c${i}`,
  slug: "demo",
  trackingNumberId: "n1",
  providerCallSid: `CA${i}`,
  source: i % 2 ? "site" : "gbp",
  caller: i === 13 ? null : `+1555555${String(1000 + i)}`,
  startedAt: `2026-11-${String(10 + (i % 15)).padStart(2, "0")}T15:0${i % 10}:00.000Z`,
  durationSeconds: i % 3 === 0 ? null : 65 + i * 7,
  dialStatus: null,
  answeredBy: null,
  status: (["answered", "missed", "voicemail", "in_progress"] as const)[i % 4]!,
  recorded: false,
});
const CALLS: readonly CallRow[] = Array.from({ length: 13 }, (_, i) => call(i + 1));
const EVIDENCE = "I understand that recording calls needs the agreement of everyone on the call, and that I must tell callers.";
const grant = (over: Partial<RecordingGrant> = {}): RecordingGrant => ({ id: "g1", slug: "demo", class: "call_recording" as never, grantedBy: "owner-with-a-rather-long-name@example-plumbing-company.example", grantedAt: AT, method: "portal_toggle", evidence: EVIDENCE, revokedAt: null, ...over });
const action = (id: string, a: string): CallActionRow => ({ id, slug: "demo", consentGrantId: "g1", class: "call_recording" as never, action: a as never, target: "n1", payload: null, performedAt: AT });
const callReady = (over: Partial<Extract<OpsCallView, { kind: "ready" }>> = {}): OpsCallView => ({ kind: "ready", numbers: [number()], grants: [], actions: [], calls: CALLS, totalCalls: CALLS.length, ...over });
const callsSec = (view: OpsCallView): ReactElement => createElement(OpsCallTrackingSection, { view, timeZone: T, live: true });

// ---- texting in a business record (#12) ----
const account = (over: Partial<SmsAccountRow> = {}): SmsAccountRow => ({
  slug: "demo",
  subaccountSid: "AC2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c",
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
const msg = (id: string, direction: "inbound" | "outbound", body: string, counterpart = "+15555550133"): SmsMessageRow =>
  ({ id, slug: "demo", direction, kind: direction === "inbound" ? "inbound" : "reply", counterpart, businessNumber: "+15555550100", body, segments: 1, providerSid: null, at: AT }) as SmsMessageRow;
const THREADS = [
  { counterpart: "+15555550133", lastAt: AT, optedOut: false, messages: [msg("m1", "inbound", "Hi, can someone come look at a leaking sink this week?"), msg("m2", "outbound", "Yes. Tomorrow at 2 PM works."), msg("m3", "inbound", `Thanks ${"W".repeat(110)} see you then`)] },
  { counterpart: "+15555550144", lastAt: AT, optedOut: true, messages: [msg("m4", "inbound", "STOP", "+15555550144")] },
];
const alertRow = (id: string, kind: "spike" | "owner_80", resource: "texts" | "call_minutes", slug = "demo"): UsageAlertRow => ({ id, slug, resource, kind, key: "2026-11-14", count: 412, baseline: kind === "spike" ? 40 : 500, at: AT });
const smsReady = (over: Partial<Extract<OpsSmsView, { kind: "ready" }>> = {}): OpsSmsView => ({
  kind: "ready",
  account: account(),
  steps: [],
  threads: [],
  consent: [],
  alerts: [],
  ledger: [],
  spikeFlag: false,
  inbound: [],
  ...over,
});
const FULL_SMS = smsReady({
  spikeFlag: true,
  sender: { ready: false, missing: "registration" },
  inbound: [
    { e164: "+15555550100", source: "site", providerAccount: "AC2", status: "ready" },
    { e164: "+15555550101", source: "gbp", providerAccount: "AC1", status: "main_account" },
    { e164: "+15555550102", source: "site", providerAccount: "AC3", status: "other_account" },
    { e164: "+15555550103", source: "site", providerAccount: "AC3", status: "no_account" },
    { e164: "+15555550104", source: "site", providerAccount: "AC3", status: "closed" },
  ],
  steps: [
    { id: "s1", slug: "demo", step: "subaccount_requested", target: "AC2d4f6a8c0e1b3d5f7a9c1e3b5d7f9a1c", at: AT },
    { id: "s2", slug: "demo", step: "campaign_requested", target: "QE2c6890da8086d771620e9b13fadeba0b", at: AT },
  ] as never,
  alerts: [alertRow("a1", "spike", "texts"), alertRow("a2", "owner_80", "call_minutes")],
  ledger: [
    { id: "l1", slug: "demo", kind: "overage", periodKey: "2026-11-01", lineItem: "Extra texts beyond the included amount", units: 40, unitCents: 3, amountCents: 120, billable: true, at: AT },
    { id: "l2", slug: "demo", kind: "registration_resubmit", periodKey: "2026-11-01", lineItem: "Texting registration resubmit", units: 1, unitCents: 1500, amountCents: 1500, billable: false, at: AT },
  ] as never,
  consent: [
    { id: "c1", slug: "demo", phone: "+15555550133", event: "opt_in", source: "call_keypress", evidence: "x", promptVersion: "a".repeat(64), at: AT },
    { id: "c2", slug: "demo", phone: "+15555550144", event: "opt_out", source: "keyword_stop", evidence: "STOP", promptVersion: null, at: AT },
  ] as never,
  threads: THREADS as never,
});
const smsSec = (view: OpsSmsView, live = true): ReactElement => createElement(OpsSmsSection, { view, timeZone: T, live });

// ---- usage spikes on the Command page (#12) ----
const spikes = (list: readonly UsageAlertRow[]): OpsSpikesView => ({ kind: "ready", spikes: list });
const spikeSec = (view: OpsSpikesView): ReactElement => createElement(OpsSpikesSection, { view, timeZone: T });

const RECORD = `${SECTION_CSS}${STATUS_SUMMARY_CSS}${RECORD_CSS}`;
const CASES: readonly Case[] = [
  { id: "gbp-off", css: "", render: () => gbp({ kind: "off" }), expect: "GBP_ENABLED is false" },
  { id: "gbp-unavailable", css: "", render: () => gbp({ kind: "unavailable" }), expect: "No Business Profile store" },
  { id: "gbp-empty", css: "", render: () => gbp(rows({ rows: [], counts: { invited: 0, pending: 0, accepted: 0, declined: 0, removed: 0 }, failing: 0, overdue: 0, writes: [] })), expect: "No invitations yet." },
  { id: "gbp-invites-and-writes", css: "", render: () => gbp(rows()), expect: "Removal overdue: 1" },
  { id: "gbp-writes-unreadable", css: "", render: () => gbp(rows({ writes: null })), expect: "Recent writes could not be read" },
  { id: "gbp-invites-only", css: "", render: () => gbp(rows({ writes: [] })), expect: "No profile writes yet." },
  { id: "calls-error", css: RECORD, render: () => callsSec({ kind: "error" }), expect: "Not readable here" },
  { id: "calls-no-number", css: RECORD, render: () => callsSec(callReady({ numbers: [], calls: [], totalCalls: 0 })), expect: "No tracking number." },
  { id: "calls-number-no-calls", css: RECORD, render: () => callsSec(callReady({ calls: [], totalCalls: 0 })), expect: "Forwards to" },
  { id: "calls-log", css: RECORD, render: () => callsSec(callReady({ numbers: [number(), number({ id: "n2", source: "gbp", e164: "+15555550101" })] })), expect: "Missed", logCells: 65 },
  { id: "calls-recording-and-truncated", css: RECORD, render: () => callsSec(callReady({ numbers: [number({ recordingEnabled: true, recordingGrantId: "g1" })], grants: [grant(), grant({ id: "g0", revokedAt: AT })], actions: [action("x1", "recording_on"), action("x2", "recording_off")], totalCalls: 240 })), expect: "Recording consent", logCells: 65 },
  { id: "sms-error", css: RECORD, render: () => smsSec({ kind: "error" }), expect: "Not readable here" },
  { id: "sms-flag-off-not-started", css: RECORD, render: () => smsSec(smsReady({ account: null }), false), expect: "SMS_TEXT_BACK_LIVE is false" },
  { id: "sms-full", css: RECORD, render: () => smsSec(FULL_SMS), expect: "Usage spike flagged" },
  { id: "sms-rejected-customer", css: RECORD, render: () => smsSec(smsReady({ account: account({ registrationStatus: "rejected", rejectionReason: "The business address could not be matched to the registered legal name on the tax record", rejectionFault: "customer" }) })), expect: "The customer's details" },
  { id: "sms-rejected-ours", css: RECORD, render: () => smsSec(smsReady({ account: account({ registrationStatus: "rejected", rejectionReason: "Our sample message was missing the opt-out line", rejectionFault: "us" as never }) })), expect: "Rejected because" },
  { id: "sms-approved-quiet", css: RECORD, render: () => smsSec(smsReady({ sender: { ready: true } })), expect: "No texts." },
  { id: "spikes-error", css: "", render: () => spikeSec({ kind: "error" }), expect: "Not readable here" },
  { id: "spikes-none", css: "", render: () => spikeSec(spikes([])), expect: "No spikes in the last" },
  { id: "spikes-list", css: "", render: () => spikeSec(spikes([alertRow("a1", "spike", "texts", LONG_SLUG), alertRow("a2", "spike", "call_minutes", "dunmore-roofing"), alertRow("a3", "spike", "texts", "elsing-electric")])), expect: "Call minutes" },
];

function document_(c: Case): string {
  const html = renderToStaticMarkup(createElement(OpsShell, { active: "businesses", logoSrc: LOGO, children: c.render() }));
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${c.id}</title><style>${PRODUCT_SURFACE_CSS}${OPS_CSS}${c.css}</style></head><body class="np">${html}</body></html>`;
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

describe.each(WIDTHS)("/ops Growth and Command screens at %i px", (width) => {
  it.each(CASES.map((c) => c.id))("the %s state fits, with tappable controls", async (id) => {
    const c = CASES.find((x) => x.id === id)!;
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`file://${join(OUT, `${id}.html`)}`, { waitUntil: "load" });
    await page.screenshot({ path: join(OUT, `${id}-${width}.png`), fullPage: true });
    const r = await page.evaluate(() => {
      const col = document.querySelector(".ops-page")!;
      const edge = col.getBoundingClientRect().right;
      // A table scrolls inside .ops-scroll or .calls-table-wrap on purpose: the box must fit, its contents may not.
      const visible = Array.from(col.querySelectorAll("*")).filter((el) => el.getClientRects().length > 0 && !el.closest(".ops-scroll table, .calls-table-wrap table"));
      const over = visible.map((el) => ({ el, by: Math.round((el.getBoundingClientRect().right - edge) * 10) / 10 })).filter((o) => o.by > 0.5);
      const controls = Array.from(col.querySelectorAll<HTMLElement>("button, a.ops-btn, a.np-btn, input:not([type=hidden]), select, textarea"));
      const label = (e: Element) => `${e.tagName}.${(e as HTMLElement).className} ${(e.textContent ?? "").trim().slice(0, 40)}`;
      return {
        text: col.textContent ?? "",
        docOver: document.documentElement.scrollWidth - window.innerWidth,
        over: over.map((o) => `${label(o.el)} by ${o.by}`),
        short: controls.filter((e) => e.getBoundingClientRect().height < 44).map(label),
        cells: (() => {
          const out = { count: 0, wrapScroll: 0, clipped: [] as string[] };
          for (const wrap of Array.from(col.querySelectorAll<HTMLElement>(".calls-table-wrap"))) {
            const box = wrap.getBoundingClientRect();
            const cells = Array.from(wrap.querySelectorAll<HTMLElement>("td")).filter((td) => td.getClientRects().length > 0);
            out.count += cells.length;
            out.wrapScroll = Math.max(out.wrapScroll, wrap.scrollWidth - wrap.clientWidth);
            for (const td of cells) {
              const r = td.getBoundingClientRect();
              if (r.left < box.left - 0.5 || r.right > box.right + 0.5 || td.scrollWidth > td.clientWidth + 1) out.clipped.push((td.textContent ?? "").trim().slice(0, 40));
            }
          }
          return out;
        })(),
      };
    });
    expect(r.text, "the state's words are on the page").toContain(c.expect);
    expect(r.docOver, "page scrolls sideways (px)").toBeLessThanOrEqual(0);
    expect(r.over, "an element sticks out of the page column").toEqual([]);
    expect(r.short, "controls under 44 px tall").toEqual([]);
    // Every call log cell shows its whole text, with nothing hidden off to the right.
    expect(r.cells.clipped, "call log cells clipped or off the box").toEqual([]);
    expect(r.cells.wrapScroll, "call log box scrolls sideways (px)").toBeLessThanOrEqual(0);
    if (c.logCells) expect(r.cells.count, "call log cells checked").toBeGreaterThanOrEqual(c.logCells);
  });
});
