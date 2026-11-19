import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_COPY } from "./copy";

/**
 * Issue #83: the Resend flip-deploy items are drafts in
 * docs/runbooks/resend-flip-deploy.md. These pins hold two things apart:
 * the drafts say exactly what the flip will say, and today's live words
 * still name Google, because SMTP is the sender until the switch moves.
 */

const RUNBOOK = readFileSync(join(process.cwd(), "docs/runbooks/resend-flip-deploy.md"), "utf8");
const PRIVACY = readFileSync(join(process.cwd(), "docs/legal/privacy.md"), "utf8");
/** The page as it reads with the switch off: any `resend_live` block (PR #204) dropped. */
const PRIVACY_SWITCH_OFF = PRIVACY.replace(/<!-- if resend_live -->[\s\S]*?<!-- end if -->\n?/g, "");
const COMPLIANCE = readFileSync(join(process.cwd(), "docs/03-compliance.md"), "utf8");

const LIVE_P10 =
  "These companies handle it for CustomerReady: Google Workspace sends the email, Supabase stores it, and Vercel hosts the site.";
const DRAFT_P10 =
  "These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site.";

const DRAFT_PV4_ROWS = [
  "| Google | Hosts our support mailbox, where replies to our email arrive |",
  "| Resend | Sends our account email, including sign-in links |",
  "| Email providers | Send our other email, from addresses kept separate from our account email |",
];

describe("Resend flip-deploy drafts (issue #83)", () => {
  it("the live P10 still names Google Workspace; the draft names Resend and keeps Google as the support mailbox", () => {
    expect(LEAD_COPY.NOTICE_P10).toBe(LIVE_P10);
    expect(DRAFT_P10).toBe(
      LIVE_P10.replace("Google Workspace sends the email,", "Resend sends the email, Google hosts our support mailbox,"),
    );
    expect(COMPLIANCE).toContain(`Drafted for the flip deploy, not yet approved: "${DRAFT_P10}"`);
    expect(RUNBOOK).toContain(`> ${LIVE_P10}`);
    expect(RUNBOOK).toContain(`> ${DRAFT_P10}`);
  });

  it("the draft P10 is not on an Approved line yet, so a flip commit cannot pass copy.test.ts without the office", () => {
    const approvedLines = COMPLIANCE.split("\n").filter((l) => /Approved[^"]*: "/.test(l));
    expect(approvedLines.some((l) => l.includes(DRAFT_P10))).toBe(false);
    expect(approvedLines.some((l) => l.includes(LIVE_P10))).toBe(true);
  });

  it("the drafted PV4 rows are in the runbook and not yet on the live privacy page", () => {
    for (const row of DRAFT_PV4_ROWS) expect(RUNBOOK).toContain(row);
    expect(PRIVACY_SWITCH_OFF).not.toMatch(/Resend/);
    expect(PRIVACY_SWITCH_OFF).toContain("| Google | Sends our email, including sign-in links |");
  });

  it("once PR #204's resend_live block is on the page, it carries the drafted rows word for word", () => {
    const block = PRIVACY.match(/<!-- if resend_live -->\n([\s\S]*?)<!-- end if -->/);
    if (!block) return; // Before #204 merges there is no block, and nothing on the page names Resend.
    expect((block[1] ?? "").trim().split("\n")).toEqual(DRAFT_PV4_ROWS);
  });

  it("the effective date is today's until the flip commit moves it", () => {
    expect(PRIVACY).toContain("**Effective date: November 19, 2026**");
    expect(RUNBOOK).toContain("> **Effective date: November 19, 2026**");
  });
});
