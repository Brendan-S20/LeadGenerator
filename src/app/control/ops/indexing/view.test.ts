import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { IndexingReview } from "@/app/_lib/ops/indexing-review";
import { navPages } from "../_components/ops-nav";
import { indexingBanner, INDEX_REFUSAL_TEXT } from "./copy";
import { IndexingDetail, IndexingList, NOT_APPROVER_LINE } from "./view";

/** Issue #41: the approval screens render, and Approve is disabled while a QA blocker is open or the site is not live. */

const AT = "2026-11-10T20:00:00.000Z";

function review(patch: Partial<IndexingReview> = {}): IndexingReview {
  return {
    slug: "alpha-roofing",
    status: "live",
    approval: { approvedAt: null, approvedBy: null },
    outreach: false,
    paying: true,
    ownerApproved: true,
    switchOn: true,
    indexable: false,
    pages: [
      { path: "/", title: "Home" },
      { path: "/roof-repair", title: "Roof repair" },
    ],
    pagesReason: null,
    qa: { passed: true, rules: [] },
    facts: [
      { label: "Name", value: "Alpha Roofing" },
      { label: "Phone", value: "(586) 555-0100" },
      { label: "Address", value: "" },
      { label: "Hours", value: "" },
      { label: "Service area", value: "Macomb County" },
    ],
    factsReview: { facts: "confirmed", confirmedAt: AT },
    events: [],
    canApprove: true,
    ...patch,
  };
}

const WRITE = { csrf: "PLACEHOLDER_CSRF_TOKEN" };

describe("IndexingDetail", () => {
  it("lists the exact pages, the QA result, the facts and both forms for the approver's session; Approve is enabled when it may run", () => {
    const html = renderToStaticMarkup(createElement(IndexingDetail, { review: review(), write: WRITE, approver: true, banner: null }));
    expect(html).toContain("Not approved.");
    expect(html).toContain("noindex, nofollow");
    expect(html).toContain("<code>/roof-repair</code>");
    expect(html).toContain("passed");
    expect(html).toContain("Macomb County");
    expect(html).toContain('name="action" value="approve_indexing"');
    expect(html).toContain('name="action" value="revoke_indexing"');
    expect(html).toContain('name="csrf" value="PLACEHOLDER_CSRF_TOKEN"');
    expect(html).not.toMatch(/<button type="submit" disabled="">\s*Approve indexing/);
    // Revoke is disabled with nothing to revoke.
    expect(html).toMatch(/<button type="submit" class="ops-idx-danger" disabled="">\s*Revoke indexing/);
  });

  it("Approve is disabled while any QA blocker is open, and while the site is not live; the blockers are named", () => {
    const blocked = renderToStaticMarkup(
      createElement(IndexingDetail, { review: review({ qa: { passed: false, rules: ["INV-9"] }, canApprove: false }), write: WRITE, approver: true, banner: null }),
    );
    expect(blocked).toMatch(/<button type="submit" disabled="">\s*Approve indexing/);
    expect(blocked).toContain("blocked: INV-9");
    const preview = renderToStaticMarkup(createElement(IndexingDetail, { review: review({ status: "preview", canApprove: false }), write: WRITE, approver: true, banner: null }));
    expect(preview).toMatch(/<button type="submit" disabled="">\s*Approve indexing/);
  });

  it("a write operator who is not the approver gets no Approve form, only the reason, and keeps Revoke", () => {
    const html = renderToStaticMarkup(createElement(IndexingDetail, { review: review({ approval: { approvedAt: AT, approvedBy: "operator:op_1" } }), write: WRITE, banner: null }));
    expect(html).not.toContain('value="approve_indexing"');
    expect(html).toContain(NOT_APPROVER_LINE.split("'")[1] as string);
    expect(html).toContain('value="revoke_indexing"');
  });

  it("an approved site shows who and when, the index verdict, the history and an enabled Revoke with the manual Search Console steps", () => {
    const html = renderToStaticMarkup(
      createElement(IndexingDetail, {
        review: review({
          approval: { approvedAt: AT, approvedBy: "operator:op_1" },
          indexable: true,
          events: [{ slug: "alpha-roofing", action: "approve", actor: "operator:op_1", paths: ["/", "/roof-repair"], reason: null, at: AT }],
        }),
        write: WRITE,
        approver: true,
        banner: indexingBanner("approved"),
      }),
    );
    expect(html).toContain("Approved 2026-11-10 by operator:op_1.");
    expect(html).toContain("index, follow");
    expect(html).toContain("2026-11-10: approve by <code>operator:op_1</code>, 2 pages");
    expect(html).toContain("Search Console");
    expect(html).not.toMatch(/<button type="submit" class="ops-idx-danger" disabled="">/);
    expect(html).toContain("Recorded. This does not list the site.");
  });

  it("says why an approved site is not listed: the switch is off, or the approval is an operator's", () => {
    const html = renderToStaticMarkup(createElement(IndexingDetail, { review: review({ switchOn: false, approval: { approvedAt: AT, approvedBy: "operator:op_1" } }), write: null, banner: null }));
    expect(html).toContain("The public host sends noindex, nofollow.");
    expect(html).toContain("The listing switch is off, so no site is listed.");
    expect(html).toContain("An operator approval does not list a site.");
  });

  it("an approved prospect site says it is never indexed; a read-only session gets no form", () => {
    const html = renderToStaticMarkup(
      createElement(IndexingDetail, { review: review({ outreach: true, approval: { approvedAt: AT, approvedBy: "operator:op_1" }, indexable: false }), write: null, banner: null }),
    );
    expect(html).toContain("A prospect site is never indexed.");
    expect(html).not.toContain("<form");
    expect(html).toContain("This session is read only.");
  });

  it("the banner reads each refusal by code and nothing for an unknown value", () => {
    expect(indexingBanner("refused_qa_blocked")).toBe(`Not approved. ${INDEX_REFUSAL_TEXT.qa_blocked}`);
    expect(indexingBanner("refused_nope")).toBeNull();
    expect(indexingBanner(["approved"])).toBeNull();
    expect(indexingBanner(undefined)).toBeNull();
  });
});

describe("IndexingList", () => {
  it("one row per site with its kind and approval, the approved count, and the nav carries the page", () => {
    const html = renderToStaticMarkup(
      createElement(IndexingList, {
        rows: [
          { slug: "alpha-roofing", status: "live", approval: { approvedAt: AT, approvedBy: "owner:acct_alpha" }, listed: true, outreach: false },
          { slug: "beta-roofing", status: "live", approval: { approvedAt: null, approvedBy: null }, listed: false, outreach: true },
          { slug: "gamma-roofing", status: "live", approval: { approvedAt: AT, approvedBy: "operator:op_1" }, listed: false, outreach: false },
        ],
        unread: false,
      }),
    );
    expect(html).toContain("1 listed");
    expect(html).toContain('href="/ops/indexing/alpha-roofing"');
    expect(html).toContain("<strong>listed, approved 2026-11-10</strong>");
    expect(html).toContain("prospect");
    expect(html).toContain("not approved");
    expect(html).toContain("not listed, approved 2026-11-10");
    expect(renderToStaticMarkup(createElement(IndexingList, { rows: [], unread: false }))).toContain("No live sites.");
    expect(navPages()).toContainEqual(expect.objectContaining({ href: "/ops/indexing", label: "Indexing" }));
  });
});
