import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { StoredIntake } from "@/app/_lib/intake/store";
import { fromIntake, fromInterest, inboxRows, triageByKey } from "@/app/_lib/ops/request-inbox";
import { RequestsInbox, TRIAGE_RESULT } from "./inbox-view";

/**
 * Issue #170: the Requests inbox as the page renders it. An Other business
 * request (#240's stored contract) shows its badge and the owner's words and
 * offers Research, Link and Close, never Create, even to a write-capable
 * session. Made-up TEST data only.
 */

const TRADE = {
  id: "t-1", error: null, submittedAt: "2026-11-16T13:00:00.000Z", businessName: "Test Harbor Plumbing", trade: "plumbing", website: null,
  ownerName: "Test Owner", email: "owner@harbor.test", phone: "6165550100", acceptsTexts: false, city: "Holland", state: "MI", towns: ["Zeeland"],
  services: ["Drains"], hours: "8 to 5", emergency: "yes", license: null, notes: null, consentEmail: true,
} as unknown as StoredIntake;
const OTHER = { ...TRADE, id: "o-1", businessName: "Test Paws", trade: "other: Dog grooming & nail trims", phone: "6165550101" } as unknown as StoredIntake;
const BUSINESSES = [{ slug: "test-harbor-plumbing", name: "Test Harbor Plumbing", phone: "(616) 555-0100", domains: [] }];
const NOW = new Date("2026-11-16T15:00:00.000Z");

function render(write: { csrf: string } | null, ledger = triageByKey([])) {
  const rows = inboxRows([fromIntake(TRADE), fromIntake(OTHER), fromInterest({ file: "i.json", businessName: "Test Bakery", email: "b@bakery.test", submittedAt: "2026-11-15T10:00:00.000Z", error: null })], ledger, BUSINESSES, NOW);
  return renderToStaticMarkup(createElement(RequestsInbox, { rows, write, businesses: BUSINESSES, filter: "all" }));
}

function item(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  const end = html.indexOf("</li>", html.indexOf("rq-more", start));
  return html.slice(start, end);
}

describe("the Requests inbox", () => {
  it("an Other request: its badge, the owner's words, no pack, and Research, Link, Close but no Create for a write session", () => {
    const other = item(render({ csrf: "tok" }), "req-start-o-1");
    expect(other).toContain("Other business: manual review");
    expect(other).toContain("Dog grooming &amp; nail trims");
    expect(other).toContain("No industry pack. Nothing is built");
    expect(other).toContain('value="request_research"');
    expect(other).toContain('value="request_link"');
    expect(other).toContain('value="request_close"');
    expect(other).not.toContain("create_prospect");
    expect(other).not.toContain("Create business record");
  });

  it("a trade request offers Create; an interest submission does not; a match is named with what matched", () => {
    const html = render({ csrf: "tok" });
    const trade = item(html, "req-start-t-1");
    expect(trade).toContain('value="create_prospect"');
    expect(trade).toContain("Test Harbor Plumbing</a> (name, phone)");
    expect(item(html, "req-interest-i.json")).not.toContain("create_prospect");
  });

  it("a read-only session sees every request and no form", () => {
    const html = render(null);
    expect(html).toContain("Other business: manual review");
    expect(html).not.toContain("<form");
  });

  it("shows the eight columns, and a linked request's state, assignee and link to the record", () => {
    const html = render(null, triageByKey([{ action: "request.link", target: "start:t-1", detail: { by: "Test Operator", slug: "test-harbor-plumbing" }, at: "2026-11-16T14:00:00.000Z" }]));
    for (const col of ["Received", "Business and contact", "Source", "Status", "Assignee", "Due", "Next step", "Matches a business?"]) expect(html).toContain(col);
    const trade = item(html, "req-start-t-1");
    expect(trade).toContain("Linked to a business");
    expect(trade).toContain("Test Operator");
    expect(trade).toContain('href="/ops/prospects/test-harbor-plumbing"');
  });

  it("issue #242: Accept and Decline (with a required reason) show on an Other request only, and only to a write session", () => {
    const html = render({ csrf: "tok" });
    const other = item(html, "req-start-o-1");
    expect(other).toContain('value="request_accept"');
    expect(other).toContain('value="request_decline"');
    expect(other).toMatch(/<select name="reason" required=""><option value="" disabled="" selected="">Pick a reason<\/option><option value="cannot_build">/);
    expect(other).toContain("neither button emails the owner");
    expect(item(html, "req-start-t-1")).not.toMatch(/request_(accept|decline)/);
    expect(item(html, "req-interest-i.json")).not.toMatch(/request_(accept|decline)/);
    expect(render(null)).not.toMatch(/request_(accept|decline)/);
  });

  it("issue #242: a Close or Link refused on a declined request tells the operator nothing was recorded", () => {
    expect(TRIAGE_RESULT.still_declined).toMatchObject({ bad: true });
    expect(TRIAGE_RESULT.still_declined?.text).toContain("Nothing recorded: this request is declined");
    expect(TRIAGE_RESULT.still_declined?.text).toContain("Reopen it first");
  });

  it("issue #242: an accepted request offers Decline but not Accept; a declined one shows its reason and offers only Reopen", () => {
    const at = "2026-11-16T14:00:00.000Z";
    const accepted = item(render({ csrf: "tok" }, triageByKey([{ action: "request.accept", target: "start:o-1", detail: { by: "Test Operator" }, at }])), "req-start-o-1");
    expect(accepted).toContain("Accepted, ready to build");
    expect(accepted).not.toContain("request_accept");
    expect(accepted).toContain("request_decline");
    const declined = item(render({ csrf: "tok" }, triageByKey([{ action: "request.decline", target: "start:o-1", detail: { by: "Test Operator", reason: "cannot_build" }, at }])), "req-start-o-1");
    expect(declined).toContain("We cannot build a good site for this kind of business, by Test Operator.");
    expect(declined).toContain('value="request_reopen"');
    expect(declined).not.toMatch(/request_(accept|decline|close|link)"/);
  });
});
