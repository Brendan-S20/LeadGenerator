import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { CONTACT_INBOX, CONTACT_INBOX_LIVE, PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
import { FOOTER_ENTITY_LINE } from "./landing-copy";
import { INBOX_TOKEN, LegalDocument, legalProblems, parseLegal, resolveLegal } from "./legal";
import { LegalPage } from "./legal-page";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";

/**
 * docs/03, ruling 2026-09-29 (sprint kk), PV1 to PV10 and TM1 to TM11: the
 * pages "must not go live with blanks" (PV1: "A placeholder is a failed
 * build"). Two locks, both pinned here: the flags are off, and even with a
 * flag on, a file that still carries a bracket or a draft marker is a 404.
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

describe("the legal pages stay off", () => {
  it("both flags are off in the committed code", () => {
    expect(PRIVACY_PAGE_APPROVED).toBe(false);
    expect(TERMS_PAGE_APPROVED).toBe(false);
  });

  it("/privacy and /terms are notFound()", () => {
    expect(digestOf(() => renderToStaticMarkup(createElement(PrivacyPage)))).toMatch(/404/);
    expect(digestOf(() => renderToStaticMarkup(createElement(TermsPage)))).toMatch(/404/);
  });

  it("with a flag flipped early, today's drafts still 404: they carry brackets and draft markers", () => {
    for (const name of ["privacy", "terms"] as const) {
      const problems = legalProblems(DRAFTS[name]);
      expect(problems.some((p) => p.startsWith("unfilled bracket")), name).toBe(true);
      expect(problems, name).toContain("the title still says (draft)");
      expect(digestOf(() => LegalPage({ name, approved: true })), name).toMatch(/404/);
    }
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
    "> **Note:** for counsel only, never published.",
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
    expect(html).not.toContain("for counsel only");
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
 * docs/03 "Ruling 2026-09-30 (sprint kk10)": PV1 and TM1 take KK10-E1's form
 * until the filing is recorded, and the inbox renders only behind
 * `CONTACT_INBOX_LIVE`, on PV1, PV8 and TM1 as everywhere, with no fallback.
 */
describe("kk10: the party lines and the contact inbox in the drafts", () => {
  const published = (md: string) => md.split(/^---$/m).slice(1).join("---");

  it("the party line is E1's form, and no draft says doing business as until the filing is recorded", () => {
    for (const [name, md] of Object.entries(DRAFTS)) {
      expect(md.replace(/\s+/g, " "), name).toContain(`${FOOTER_ENTITY_LINE} "We" means The North Consulting LLC,`);
      // Outside the drafts' notes, which name E2 only to say it waits.
      const body = parseLegal(published(md))
        .map((b) => JSON.stringify(b))
        .join("\n");
      expect(body, name).not.toMatch(/doing business as/i);
      expect(body, name).not.toContain("[ENTITY TYPE]");
    }
  });

  it("no draft spells an address: every PV1, PV8 and TM1 inbox is the token, and each draft has one", () => {
    // Outside the notes: PV1's party line, PV8's request line and the Contact block; TM1 and section 14.
    const uses = (md: string) => md.split("\n").filter((l) => !l.startsWith(">")).join("\n").split(INBOX_TOKEN).length - 1;
    expect(uses(DRAFTS.privacy)).toBe(3);
    expect(uses(DRAFTS.terms)).toBe(2);
    for (const [name, md] of Object.entries(DRAFTS)) {
      expect(md, name).not.toContain("[EMAIL ADDRESS]");
      expect(md, name).not.toContain(CONTACT_INBOX);
      expect(md, name).not.toMatch(/[\w.+-]+@customerready\.app/);
    }
  });

  it("while the inbox is off, the token is a problem and nothing fills it; on, the one constant fills every use", () => {
    expect(CONTACT_INBOX_LIVE).toBe(false);
    for (const [name, md] of Object.entries(DRAFTS)) {
      expect(legalProblems(md), name).toContain("the contact inbox is not live (KK10-C1)");
      expect(resolveLegal(md), name).toBe(md);
      expect(legalProblems(md, CONTACT_INBOX), name).not.toContain("the contact inbox is not live (KK10-C1)");
      const filled = resolveLegal(md, CONTACT_INBOX);
      expect(filled, name).not.toContain(INBOX_TOKEN);
      expect(filled.split(CONTACT_INBOX).length - 1, name).toBe(md.split(INBOX_TOKEN).length - 1);
    }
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
    expect(DRAFTS.terms.replace(/\s+/g, " ")).toContain(
      "The landing page links these terms (spec 12.10, answer 10, K3-Q10). X1 binds them never to contradict an approved string on any surface.",
    );
  });
});
