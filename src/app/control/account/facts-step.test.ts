import { createElement } from "react";
import { vi } from "vitest";

// The step renders only with the flag on; its error lines join the page only then (KK6-M2).
vi.mock("@/app/_lib/accounts/fact-confirm-flag", () => ({ FACT_CONFIRM_STEP_ENABLED: true }));
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ACCOUNT_STATE_COPY } from "@/app/_lib/accounts/copy";
import {
  FACT_LABELS,
  FACTS_ATTEST_LABEL,
  FACTS_CONFIRM_BUTTON,
  FACTS_ERROR_LINES,
  FACTS_HELD_LINE,
  FACTS_PLANS_WAIT_LINE,
  FACTS_REPORT_BUTTON,
  FACTS_REPORTED_LINE,
  FACTS_STEP_HEADING,
  FACTS_UNAVAILABLE_LINE,
  FACTS_DRAFT_CONFIRM_BUTTON,
  FACTS_DRAFT_HEADING,
  FACTS_DRAFT_INTRO,
  FACTS_REBUILD_DRAFT_HEADING,
  FACTS_REBUILD_DRAFT_INTRO,
  FACTS_DRAFT_PUBLISH_BUTTON,
  FACTS_DRAFT_PUBLISHED_LINE,
  FACTS_DRAFT_WAITING_LINE,
} from "@/app/_lib/accounts/fact-confirm-copy";
import type { FactsGate } from "@/app/_lib/accounts/fact-confirm-gate";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { WAITING_LABEL } from "./portal/overview";
import { AccountView, type AccountViewProps } from "./view";

/**
 * The confirm step on /account (L10-kk2), rendered through the real
 * `AccountView`. With no gate or an `off` gate the page is byte for byte what
 * it was before the step existed. With the step on, the plan buttons render
 * only for confirmed facts; otherwise the ladder is informational under the
 * wait line. On a paid plan the step renders only for an operator's update
 * with an unpublished draft waiting (ADR-0041).
 */

const noop = async () => {};
const VERSION = "a".repeat(64);
const rows = [
  { key: "displayName" as const, label: FACT_LABELS.displayName, lines: ["Alpha Roofing"] },
  { key: "city" as const, label: FACT_LABELS.city, lines: ["Dearborn"] },
  { key: "services" as const, label: FACT_LABELS.services, lines: ["Roof repair", "Gutters"] },
];

function render(gate: FactsGate | undefined, over: Partial<AccountViewProps> = {}, record: Partial<SubscriptionRecord> = {}): string {
  const subscription: SubscriptionRecord = { ...emptySubscription("alpha-roofing"), state: "claimed", ownerEmail: "owner@alpha.test", ...record };
  return renderToStaticMarkup(
    createElement(AccountView, {
      businessName: "Alpha Roofing",
      email: "owner@alpha.test",
      subscription,
      previewLink: null,
      renewal: null,
      receiptRows: [],
      statusView: { state: subscription.state === "claimed" ? "claimed" : "canceled", line: ACCOUNT_STATE_COPY.claimed, canceledSiteLine: null, exportProfile: null, exportSite: null },
      query: {},
      cancelAction: noop,
      chooseTierAction: noop,
      updateCardAction: noop,
      ...(gate ? { factsGate: gate, confirmFactsAction: noop, reportFactsAction: noop } : {}),
      ...over,
    }),
  );
}

/** React's text escaping, for comparing a copy constant with rendered markup. */
const esc = (text: string) => text.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;");

const tierButtons = (html: string) => (html.match(/name="tier"/g) ?? []).length;

describe("the account page with the step off", () => {
  it("renders exactly as before: no step, a button for each available plan (issue #625: Foundation alone)", () => {
    const before = render(undefined);
    expect(render({ kind: "off" })).toBe(before);
    expect(tierButtons(before)).toBe(1);
    expect(before).not.toContain(FACTS_STEP_HEADING);
    expect(before).not.toContain(esc(FACTS_PLANS_WAIT_LINE));
  });
});

describe("the account page with the step on", () => {
  it("waiting: shows every fact, the version, the box and both forms, and no plan button", () => {
    const html = render({ kind: "needs_confirmation", factsVersion: VERSION, rows });
    expect(html).toContain(FACTS_STEP_HEADING);
    for (const row of rows) {
      expect(html).toContain(`<dt>${row.label}</dt>`);
      for (const line of row.lines) expect(html).toContain(line);
    }
    expect(html.match(new RegExp(`name="factsVersion" value="${VERSION}"`, "g"))).toHaveLength(2);
    expect(html).toContain('<input type="checkbox" required="" name="attest" value="yes"/>');
    expect(html).toContain(esc(FACTS_ATTEST_LABEL));
    expect(html).toContain(FACTS_CONFIRM_BUTTON);
    expect(html).toContain(FACTS_REPORT_BUTTON);
    for (const row of rows) expect(html).toContain(`name="wrong" value="${row.key}"`);
    expect(html).toContain('name="note"');
    expect(html).toContain('maxLength="1000"');
    expect(tierButtons(html)).toBe(0);
    expect(html).toContain(esc(FACTS_PLANS_WAIT_LINE));
    // The step sits above the plans.
    expect(html.indexOf(FACTS_STEP_HEADING)).toBeLessThan(html.indexOf("Choose a plan"));
  });

  it("held: says so, offers neither form, and no plan button", () => {
    const html = render({ kind: "held", factsVersion: VERSION, reportedAt: "2026-09-29T12:00:00.000Z" }, { query: { facts: "reported" } });
    expect(html).toContain(esc(FACTS_HELD_LINE));
    expect(html).toContain(esc(FACTS_REPORTED_LINE));
    expect(html).not.toContain('name="attest"');
    expect(html).not.toContain('name="note"');
    expect(tierButtons(html)).toBe(0);
    // The owner has already checked; the wait line is for a step still waiting.
    expect(html).not.toContain(esc(FACTS_PLANS_WAIT_LINE));
  });

  it("unavailable: one line, no forms, no plan button", () => {
    const html = render({ kind: "unavailable", reason: "site_out_of_date" });
    expect(html).toContain(esc(FACTS_UNAVAILABLE_LINE));
    expect(html).not.toContain('name="attest"');
    expect(tierButtons(html)).toBe(0);
  });

  it("confirmed: the confirmed line and the available plan buttons", () => {
    const html = render({ kind: "confirmed", factsVersion: VERSION, confirmedAt: "2026-09-29T12:00:00.000Z", rows });
    expect(html).toMatch(/You confirmed these facts on [A-Z][a-z]+day, September 29\./);
    expect(tierButtons(html)).toBe(1);
    expect(html).not.toContain(esc(FACTS_PLANS_WAIT_LINE));
    expect(html).not.toContain('name="attest"');
  });

  it("resubscribing after a cancel goes through the same step", () => {
    const html = render({ kind: "needs_confirmation", factsVersion: VERSION, rows }, {}, { state: "canceled", canceledAt: "2026-09-20T12:00:00.000Z" });
    expect(html).toContain(FACTS_STEP_HEADING);
    expect(tierButtons(html)).toBe(0);
  });

  it("never renders on a paid plan without a waiting draft", () => {
    const html = render({ kind: "needs_confirmation", factsVersion: VERSION, rows }, {}, { state: "active", tier: "foundation", activeSessionId: "cs_test_1", live: false });
    expect(html).not.toContain(FACTS_STEP_HEADING);
    expect(html).not.toContain(FACTS_DRAFT_HEADING);
  });

  it.each(["active", "past_due"] as const)("ADR-0041, %s: a draft waiting shows the updated facts, says live stays, and confirms to publish", (state) => {
    const html = render(
      { kind: "needs_confirmation", factsVersion: VERSION, rows, draft: true },
      {},
      { state, tier: "foundation", activeSessionId: "cs_test_1", live: false },
    );
    expect(html).toContain(FACTS_DRAFT_HEADING);
    expect(html).toContain(esc(FACTS_DRAFT_INTRO));
    expect(html).toContain(FACTS_DRAFT_CONFIRM_BUTTON);
    expect(html).toContain(esc(FACTS_ATTEST_LABEL));
    expect(html).toContain(`name="factsVersion" value="${VERSION}"`);
    expect(html).not.toContain(FACTS_STEP_HEADING);
    // The plan ladder is a claimed or canceled owner's; a paying owner sees none here.
    expect(tierButtons(html)).toBe(0);
  });

  it("changed facts keep the 'updated' heading and intro; an unchanged rebuild draft gets the neutral ones", () => {
    const paid = { state: "active", tier: "foundation", activeSessionId: "cs_test_1", live: false } as const;
    const changed = render({ kind: "needs_confirmation", factsVersion: VERSION, rows, draft: true }, {}, paid);
    expect(changed).toContain(FACTS_DRAFT_HEADING);
    expect(changed).toContain(esc(FACTS_DRAFT_INTRO));
    expect(changed).not.toContain(esc(FACTS_REBUILD_DRAFT_INTRO));
    const same = render({ kind: "needs_confirmation", factsVersion: VERSION, rows, draft: true, factsUnchanged: true }, {}, paid);
    expect(same).toContain(FACTS_REBUILD_DRAFT_HEADING);
    expect(same).toContain(esc(FACTS_REBUILD_DRAFT_INTRO));
    expect(same).not.toContain(FACTS_DRAFT_HEADING);
    expect(same).not.toContain("We updated your business facts");
    expect(same).toContain(FACTS_DRAFT_CONFIRM_BUTTON);
    expect(same).toContain(esc(FACTS_ATTEST_LABEL));
  });

  it("a draft waiting while the public site is not up never says the live site has not changed", () => {
    const html = render(
      { kind: "needs_confirmation", factsVersion: VERSION, rows, draft: true },
      { liveSiteUp: false },
      { state: "active", tier: "foundation", activeSessionId: "cs_test_1", live: false },
    );
    expect(html).toContain(FACTS_DRAFT_HEADING);
    expect(html).not.toContain(esc(FACTS_DRAFT_INTRO));
    expect(html).not.toContain("Your live site has not changed");
    expect(html).toContain(FACTS_DRAFT_CONFIRM_BUTTON);
  });

  it("ADR-0041: confirmed but not yet live offers the publish again; the result lines render", () => {
    const paid = { state: "active" as const, tier: "foundation" as const, activeSessionId: "cs_test_1", live: false };
    const waiting = render({ kind: "confirmed", factsVersion: VERSION, confirmedAt: "2026-10-29T12:00:00.000Z", rows, draft: true }, { query: { facts: "publish_waiting" } }, paid);
    expect(waiting).toContain(FACTS_DRAFT_PUBLISH_BUTTON);
    expect(waiting).toContain(esc(FACTS_DRAFT_WAITING_LINE));
    expect(waiting).not.toContain('name="attest"');
    const published = render({ kind: "confirmed", factsVersion: VERSION, confirmedAt: "2026-10-29T12:00:00.000Z", rows }, { query: { facts: "published" } });
    expect(published).toContain(esc(FACTS_DRAFT_PUBLISHED_LINE));
  });

  it("every refusal code has its line", () => {
    for (const [code, line] of Object.entries(FACTS_ERROR_LINES)) {
      expect(render(undefined, { query: { error: code } })).toContain(esc(line));
    }
  });
});

describe("issue #896: Plan & domain links to the facts on My site", () => {
  const link = 'href="/account?tab=site#facts-heading"';
  const waiting: FactsGate = { kind: "needs_confirmation", factsVersion: VERSION, rows };

  it("links while the facts wait for confirmation, with the Overview's own words", () => {
    const html = render(waiting, { tab: "plan" });
    expect(html).toContain(link);
    expect(html).toContain(`>${WAITING_LABEL.confirm_facts}</a>`);
  });

  it("also links when no phone is on file, where the status line still points at the facts", () => {
    expect(render(waiting, { tab: "plan", phoneMissing: true })).toContain(link);
  });

  it("drops the link once the facts are confirmed", () => {
    const html = render({ kind: "confirmed", factsVersion: VERSION, confirmedAt: "2026-09-29T12:00:00.000Z", rows }, { tab: "plan" });
    expect(html).not.toContain(link);
  });

  it("has no link while we check reported facts, or when the step is off", () => {
    expect(render({ kind: "held", factsVersion: VERSION, reportedAt: "2026-09-29T12:00:00.000Z" }, { tab: "plan" })).not.toContain(link);
    expect(render({ kind: "off" }, { tab: "plan" })).not.toContain(link);
  });
});
