import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { OwnerProfileSyncView } from "@/app/_lib/gbp/profile-panel";
import { PROFILE_CHANGE_UNCONFIRMED_LINE } from "@/app/_lib/gbp/unconfirmed-copy";
import { GbpProfileSyncSection } from "./gbp-profile-sync";

const noop = async () => undefined;
const PLAN = "a".repeat(64);
const render = (view: OwnerProfileSyncView | null) => renderToStaticMarkup(createElement(GbpProfileSyncSection, { view, approveAction: noop }));
const text = (html: string) => html.replace(/<(style|script)\b[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/\s+/g, " ").trim();
const preview = (moved = false): OwnerProfileSyncView => ({
  kind: "preview",
  planId: PLAN,
  connectionId: "conn-1",
  moved,
  changes: [
    { field: "phone", label: "Phone number", after: "(313) 555-0142" },
    { field: "hours", label: "Hours", after: "Mon 8:00-17:00" },
  ],
});

// Brendan's five lines, approved as written Dec 12, 2026 (issue #64).
const L1 = "Proposed changes to your Google profile";
const L2 = "We compared your Google Business Profile with the facts you confirmed. Nothing changes on Google until you approve.";
const L3 = "Approve and update my Google profile";
const L4 = "Your facts or your profile changed since you looked. Here is the updated list.";
const L5 = "Your Google profile already matches the facts you confirmed.";

describe("the /account profile panel section", () => {
  it("renders nothing while hidden (GBP_ENABLED false) or with no view", () => {
    expect(render({ kind: "hidden" })).toBe("");
    expect(render(null)).toBe("");
  });

  it("the preview is exactly heading, lead, field labels with values, and the button", () => {
    const html = render(preview());
    expect(text(html)).toBe(`${L1} ${L2} Phone number (313) 555-0142 Hours Mon 8:00-17:00 ${L3}`);
    expect(html).toContain(`name="planId" value="${PLAN}"`);
  });

  it("a moved plan adds line 4 before the list", () => {
    expect(text(render(preview(true)))).toBe(`${L1} ${L4} ${L2} Phone number (313) 555-0142 Hours Mon 8:00-17:00 ${L3}`);
  });

  it("an open record with no message: heading and values only", () => {
    const html = render({ ...preview(true), checking: true } as OwnerProfileSyncView);
    expect(text(html)).toBe(`${L1} Phone number (313) 555-0142 Hours Mon 8:00-17:00`);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("while a change is unconfirmed: heading, the approved message and the values, with no button and no lead", () => {
    const html = render({ ...preview(true), checking: true, unconfirmed: true } as OwnerProfileSyncView);
    expect(text(html)).toBe(`${L1} ${PROFILE_CHANGE_UNCONFIRMED_LINE} Phone number (313) 555-0142 Hours Mon 8:00-17:00`);
    expect(html).not.toContain("<form");
    expect(html).not.toContain("<button");
  });

  it("nothing to change is heading and line 5 only, with no button", () => {
    const html = render({ kind: "matches" });
    expect(text(html)).toBe(`${L1} ${L5}`);
    expect(html).not.toContain("<form");
  });

  it("the action sends only the plan id and connection id; the tenant comes from the session", () => {
    const src = readFileSync(new URL("./gbp-profile-sync-actions.ts", import.meta.url), "utf8");
    expect(src).toContain("currentSession()");
    expect(src).toContain('formData.get("planId")');
    expect(src).toContain('formData.get("connectionId")');
    expect(src.match(/formData\.get\(/g)).toHaveLength(2);
  });
});
