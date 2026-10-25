import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { CONTACT_INBOX, CONTACT_INBOX_LIVE, PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
import { OPERATOR_ADDRESS_LINE_1, OPERATOR_ADDRESS_LINE_2, OPERATOR_EMAIL, OPERATOR_NAME, OPERATOR_PHONE } from "./landing-copy";
import { INBOX_TOKEN, LegalDocument, legalProblems, parseLegal, resolveLegal } from "./legal";
import { LegalPage } from "./legal-page";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";

/**
 * docs/03, ruling 2026-09-29 (sprint kk), PV1 to PV10 and TM1 to TM11: the
 * pages "must not go live with blanks" (PV1: "A placeholder is a failed
 * build"). Two locks, both pinned here: the flags are on only with final
 * files, and a file that still carries a bracket or a draft marker is a 404.
 */

function digestOf(fn: () => unknown): string {
  try {
    fn();
  } catch (err) {
    return String((err as { digest?: unknown }).digest ?? "");
  }
  return "";
}

const DRAFTS = {
  privacy: readFileSync(join(process.cwd(), "docs/legal/privacy.md"), "utf8"),
  terms: readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8"),
};

describe("the legal pages are published from final files", () => {
  it("both flags are on in the committed code", () => {
    expect(PRIVACY_PAGE_APPROVED).toBe(true);
    expect(TERMS_PAGE_APPROVED).toBe(true);
  });

  it("/privacy and /terms render the final markdown", () => {
    const privacy = renderToStaticMarkup(createElement(PrivacyPage));
    const terms = renderToStaticMarkup(createElement(TermsPage));
    // Privacy moved on 2026-10-23 (issue #55): it names the Terms acceptance kept at checkout. Terms did not change.
    expect(privacy).toContain(`Effective date: October 23, 2026`);
    expect(privacy).toContain("When you pay, we keep a record that you agreed to our Terms");
    expect(terms).toContain(`Effective date: October 12, 2026`);
    for (const html of [privacy, terms]) {
      expect(html).toContain(OPERATOR_NAME);
      expect(html).toContain(OPERATOR_ADDRESS_LINE_1);
      expect(html).toContain(OPERATOR_ADDRESS_LINE_2);
      expect(html).toContain(OPERATOR_EMAIL);
      expect(html).toContain(OPERATOR_PHONE);
      expect(html).not.toMatch(/\[[A-Z][A-Z0-9 ,.'&/-]*\]/);
      expect(html).not.toMatch(/\(draft\)|Draft|this draft/i);
      expect(html).not.toMatch(new RegExp("law" + "yer|legal " + "review", "i"));
      expect(html).not.toContain("7 business days");
    }
  });

  it("with a flag flipped early, a draft still 404s when it carries brackets and draft markers", () => {
    for (const name of ["privacy", "terms"] as const) {
      const draft = `# ${name} (draft)\n\n[DATE]\n`;
      const problems = legalProblems(draft);
      expect(problems.some((p) => p.startsWith("unfilled bracket")), name).toBe(true);
      expect(problems, name).toContain("the title still says (draft)");
      expect(digestOf(() => LegalPage({ name, approved: false })), name).toMatch(/404/);
    }
  });

  it("/privacy says what the /start form keeps, beside the home page waitlist section", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    const home = html.indexOf("When you join the waitlist on our home page");
    const start = html.indexOf("When you fill in our start form");
    expect(home).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(home);
    expect(html).toContain(
      "We keep your business name, your email address, your state, the city if you give one, and the time you asked. We use them for your request and nothing else.",
    );
    expect(html).toContain(
      "We keep what you type: your business name, trade, website, your name, email, business phone, whether it takes texts, main city and state, towns, services, hours, whether you take emergency calls, license number and your note, that you agreed we may email you, and the time you sent it. We use it to reply to you and, when we open, to build your site. Nothing else.",
    );
    expect(html).toContain(
      "To stop the form being flooded, we count requests per hour from each network address and each email, the same way as the home page form. Our server log keeps only the time.",
    );
  });

  it("/privacy keeps both request forms 180 days unless the sender becomes a customer (issue #39)", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    const rows = [...html.matchAll(/<tr><td>([^<]*)<\/td><td>([^<]*)<\/td><\/tr>/g)].map((m) => [m[1], m[2]]);
    const rule = "180 days from when you send it, unless you become a customer";
    expect(rows).toContainEqual(["A request from the home page form", rule]);
    expect(rows).toContainEqual(["A request from our start form", rule]);
    expect(html).not.toContain("<td>A request from the home page form</td><td>Until you ask us to delete it</td>");
  });

  it("the committed files have no publication problems", () => {
    expect(legalProblems(DRAFTS.privacy)).toEqual([]);
    expect(legalProblems(DRAFTS.terms)).toEqual([]);
  });
});

describe("the renderer, for the day the files are final", () => {
  const FINAL = [
    "# Privacy",
    "",
    "**Last updated: October 1, 2026**",
    "",
    "This paragraph is prose that the drafts hard-wrap near a hundred columns, so it",
    "continues onto a second line.",
    "",
    "> **Note:** draft note, never published.",
    "",
    "## Cookies",
    "",
    "- one item",
    "  continued",
    "- two",
    "",
    "| Cookie | What |",
    "|---|---|",
    "| `nl_account_session` | Keeps you signed in |",
    "",
    "## Contact",
    "",
    "The North LLC",
    "1 Main St",
    "Town, MI 48000",
    "",
  ].join("\n");

  it("has no problems when nothing is left to fill", () => {
    expect(legalProblems(FINAL)).toEqual([]);
  });

  it("drops the notes and renders headings, prose, lists, tables and the address block", () => {
    const html = renderToStaticMarkup(createElement(LegalDocument, { md: FINAL }));
    expect(html).not.toContain("draft note");
    expect(html).not.toContain("Note:");
    expect(html).toContain('<h1 class="np-h1">Privacy</h1>');
    expect(html).toContain(
      "<p>This paragraph is prose that the drafts hard-wrap near a hundred columns, so it continues onto a second line.</p>",
    );
    expect(html).toContain("<li>one item continued</li>");
    expect(html).toContain("<code>nl_account_session</code>");
    expect(html).toContain("The North LLC<br/>1 Main St<br/>Town, MI 48000");
    expect(html).toContain("<strong>Last updated: October 1, 2026</strong>");
  });

  it("never passes the file through as HTML", () => {
    const html = renderToStaticMarkup(createElement(LegalDocument, { md: "# T\n\n<script>alert(1)</script> <b>x</b>\n" }));
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
  });

  it("drops every note in today's drafts", () => {
    for (const md of Object.values(DRAFTS)) {
      const blocks = parseLegal(md);
      expect(blocks.some((b) => b.kind === "quote" && b.text.includes("Note"))).toBe(false);
    }
  });
});

/**
 * docs/03 "Ruling 2026-09-30 (sprint kk10)" kept the CustomerReady inbox
 * behind `CONTACT_INBOX_LIVE`. Issue #26 made the same address the published
 * operator contact (`OPERATOR_EMAIL`), spelled in the files, not through the
 * token.
 */
describe("kk10: page contact and the CustomerReady inbox", () => {
  it("the legal files publish the operator contact, spelled out, with no inbox token", () => {
    expect(CONTACT_INBOX_LIVE).toBe(false);
    expect(OPERATOR_EMAIL).toBe(CONTACT_INBOX);
    for (const [name, md] of Object.entries(DRAFTS)) {
      expect(md, name).toContain(OPERATOR_NAME);
      expect(md, name).toContain(OPERATOR_ADDRESS_LINE_1);
      expect(md, name).toContain(OPERATOR_ADDRESS_LINE_2);
      expect(md, name).toContain(OPERATOR_EMAIL);
      expect(md, name).toContain(OPERATOR_PHONE);
      expect(md, name).not.toContain(INBOX_TOKEN);
    }
  });

  it("while the inbox is off, the token is a problem and nothing fills it; on, the one constant fills every use", () => {
    expect(CONTACT_INBOX_LIVE).toBe(false);
    const FINAL_WITH_INBOX = "# Privacy\n\n## Contact\n\nThe North Consulting LLC\n" + INBOX_TOKEN + "\n";
    expect(legalProblems(FINAL_WITH_INBOX, null)).toEqual(["the contact inbox is not live (KK10-C1)"]);
    expect(legalProblems(FINAL_WITH_INBOX, CONTACT_INBOX)).toEqual([]);
    const off = renderToStaticMarkup(createElement(LegalDocument, { md: resolveLegal(FINAL_WITH_INBOX, null) }));
    expect(off).not.toContain("@");
    const on = renderToStaticMarkup(createElement(LegalDocument, { md: resolveLegal(FINAL_WITH_INBOX, CONTACT_INBOX) }));
    expect(on).toContain(`The North Consulting LLC<br/>${CONTACT_INBOX}`);
    expect(legalProblems("{{SOMETHING_ELSE}}", CONTACT_INBOX)).toContain("unknown {{token}}");
  });

  it("the terms preface no longer quotes the refused K3-Q10 sentence, and says what the ruling gives", () => {
    expect(DRAFTS.terms).not.toContain("They say the same thing this page does");
    expect(DRAFTS.terms.replace(/\s+/g, " ")).toContain("These are the terms for CustomerReady. They are the whole deal.");
  });

  it("terms section 1 sells only Foundation today and lists the photo link as coming", () => {
    const section1 = DRAFTS.terms.slice(DRAFTS.terms.indexOf("## 1."), DRAFTS.terms.indexOf("## 2."));
    expect(section1).toContain("Only Foundation is for sale today. Growth and Command are coming soon, and you cannot buy them yet.");
    expect(section1).toContain("When you pay for Foundation, you get:");
    expect(section1).not.toMatch(/any plan|All three plans include/);
    const today = section1.slice(0, section1.indexOf("Coming, not included yet:"));
    const coming = section1.slice(section1.indexOf("Coming, not included yet:"));
    expect(today).not.toContain("A link to add photos from your phone.");
    expect(coming).toContain("A link to add photos from your phone.");
    for (const price of ["| Foundation | $149 a month |", "| Growth | $299 a month |", "| Command | $549 a month |"]) {
      expect(DRAFTS.terms).toContain(price);
    }
  });
});
