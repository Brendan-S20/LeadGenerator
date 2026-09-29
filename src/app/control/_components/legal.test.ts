import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
import { LegalDocument, legalProblems, parseLegal } from "./legal";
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
