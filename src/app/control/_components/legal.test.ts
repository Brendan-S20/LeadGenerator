import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { CONTACT_INBOX, CONTACT_INBOX_LIVE, LEAD_CAPTURE_LIVE, PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "./launch-flags";
import { LEAD_NOTICE_EFFECTIVE_DATE } from "@/app/_lib/leads/copy";
import { LEAD_RETENTION_AFTER_END_DAYS, LEAD_RETENTION_DAYS } from "@/app/_lib/leads/purge";
import { LEAD_THROTTLE_CODE_RETENTION_DAYS } from "@/app/_lib/leads/throttle-sweep";
import { LEAD_FIELD_SPECS, type LeadFieldKey } from "@/lib/schemas/lead";
import { OPERATOR_ADDRESS_LINE_1, OPERATOR_ADDRESS_LINE_2, OPERATOR_EMAIL, OPERATOR_NAME, OPERATOR_PHONE, STEP_AFTER, STEP_BUILD, STEP_LOOK } from "./landing-copy";
import { FEATURE_CONDITIONS, LADDER_LINE, LADDER_LINE_AFTER, LADDER_LINE_OUTREACH, LADDER_LINE_PREVIEW, pricingFaq } from "@/app/_lib/billing/copy";
import { INBOX_TOKEN, LEGAL_CSS, LegalDocument, legalConditions, legalProblems, parseLegal, resolveBlocks, resolveLegal } from "./legal";
import { LegalPage } from "./legal-page";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";
import { SMS_LINES } from "@/app/_lib/legal/tenant";
import { REVIEW_CACHE_DAYS } from "@/app/_lib/gbp/sync";
import { WRITE_RETENTION_MS } from "@/app/_lib/gbp/write-recovery";
import { ATTEMPT_RETENTION_DAYS } from "@/app/_lib/review-replies/attempt-retention";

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
    // Both moved on 2026-10-23: issue #53 took the photo Coming line out of Terms and added Google to the Privacy processors as our sender; issue #52 moved Terms sections 8 and 9 to the period-end and retry rules.
    // Issue #55 added the Terms acceptance kept at checkout to Privacy on the same date.
    // Both moved again on 2026-10-27: issue #74 added the texts and calls sections Twilio and CTIA require.
    // Both moved on 2026-11-12: issue #12 follow-up 1 took "not available yet" out of Privacy "Texts and calls" and Terms 14, and the launch qualifier off the Privacy Twilio row.
    // Privacy moved again the same day: issue #83 named Resend as our account email sender and Google as the support mailbox host.
    // Privacy moved alone on 2026-11-18: issue #257 added that a single disputed photo is swapped for a plain placeholder while we look into it.
    // Privacy moved alone on 2026-11-19: issue #259 switched on the quote form, so the section for people who send a request now shows.
    // Both moved on 2026-12-09: Brendan approved the texting, STOP, quote-request (present tense) and domain lines (assignment 8b81c30e).
    // Privacy moved alone on 2026-12-25: issue #64 added the section for a connected Google Business Profile and the changed Google row.
    expect(privacy).toContain(`Effective date: December 25, 2026`);
    expect(privacy).toContain("When you pay, we keep a record that you agreed to our Terms");
    // Terms moved alone on 2026-11-09: Brendan approved section 1 listing Foundation, Growth and Command as for sale.
    // Both moved on 2026-11-10: issue #153 re-cut Terms section 1 and the Privacy waitlist and preview passages to how the product works now.
    // Terms moved alone on 2026-11-18: section 11 gained "As it is", "The most we owe you" and "Your calls, texts and requests" (docs/03 ruling 2026-11-18).
    // Terms moved alone on 2026-12-27 (section 8), after 2026-12-26: the opening paragraph says nobody will call "to sell you something".
    expect(terms).toContain(`Effective date: December 27, 2026`);
    expect(terms).toContain("Nobody here will call you to sell you something, and no one can promise you something that is not written here.");
    expect(terms).toContain("the most we owe you, for everything together, is what you paid us in the 12 months before it happened.");
    expect(terms).toContain("This does not cover anything we did wrong ourselves.");
    for (const html of [privacy, terms]) expect(html).not.toContain("&lt;!--");
    for (const html of [privacy, terms]) {
      expect(html).toContain(OPERATOR_NAME);
      expect(html).toContain(OPERATOR_ADDRESS_LINE_1);
      expect(html).toContain(OPERATOR_ADDRESS_LINE_2);
      expect(html).toContain(OPERATOR_EMAIL);
      expect(html).toContain(OPERATOR_PHONE);
      expect(html).not.toMatch(/\[[A-Z][A-Z0-9 ,.'&/-]*\]/);
      // The Google section's approved words speak of drafted replies; it is pinned word for word below.
      const outsideGoogle = html.replace(/If you connect your Google Business Profile<[\s\S]*?When you pay</, "");
      expect(outsideGoogle).not.toMatch(/\(draft\)|Draft|this draft/i);
      expect(html).not.toMatch(new RegExp("law" + "yer|legal " + "review", "i"));
      expect(html).not.toContain("7 business days");
    }
  });

  it("the rendered /privacy and /terms carry the texts and calls sections, not only the markdown (issue #74)", () => {
    // tenant.test.ts checks the files; this checks what is served, so a section moved inside a
    // conditional block cannot drop off the live page while every file check still passes.
    const amp = (line: string) => line.replace(/&/g, "&amp;");
    const privacy = renderToStaticMarkup(createElement(PrivacyPage));
    const terms = renderToStaticMarkup(createElement(TermsPage));
    expect(privacy).toContain("Texts and calls");
    expect(privacy).toContain("Twilio");
    expect(privacy).toContain("We never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions.");
    expect(terms).toContain("14. Texts and calls");
    for (const html of [privacy, terms]) {
      for (const line of [SMS_LINES.ALERTS_FREQUENCY, SMS_LINES.RATES]) expect(html).toContain(amp(line));
      // The served pages bold the two keywords; the words are SMS_LINES.HELP_STOP's own.
      expect(SMS_LINES.HELP_STOP).toBe("Reply HELP for help. Reply STOP to opt out.");
      expect(html).toContain("Reply <strong>HELP</strong> for help. Reply <strong>STOP</strong> to opt out.");
    }
    expect(terms).toContain(SMS_LINES.CARRIERS);
    // Issue #12 follow-up 1: the served pages carry no launch qualifier.
    for (const html of [privacy, terms]) expect(html).not.toMatch(/not available yet|When texts and calls launch/);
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

  it("/privacy says what the /start form keeps; with the flag on the home page request section is gone, with it off it sits before the start form's", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    // START_FORM_LIVE is on: the rendered page carries the /start section only.
    expect(html).toContain("When you send us the form at /start");
    expect(html).not.toContain("When you request your site on our home page");
    expect(html).not.toContain("When you fill in our start form");
    expect(html).toContain(
      "We keep what you type: your business name, trade, website, your name, email, business phone, whether it takes texts, main city and state, towns, services, hours, whether you take emergency calls, license number, business street address and your note, that you agreed we may email you, and the time you sent it. We use it to reply to you and to build your site. Nothing else.",
    );
    expect(html).toContain(
      "To stop the form being flooded, we count requests per hour from each network address and each email. Our server log keeps only the time.",
    );
    // Issue #153: plans are for sale and the home page has no waitlist.
    expect(html).not.toMatch(/waitlist|when we open/i);
    // The flag-off side, resolved from the same file: both sections, home first.
    const off = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, { start_form_live: false, billing_live: false, resend_live: false, lead_capture_live: false });
    const home = off.indexOf("When you request your site on our home page");
    const start = off.indexOf("When you fill in our start form");
    expect(home).toBeGreaterThan(-1);
    expect(start).toBeGreaterThan(home);
    expect(off).toContain(
      "We keep your business name, your email address, your state, the city if you give one, and the time you asked. We use them for your request and nothing else.",
    );
    expect(off).toContain(
      "To stop the form being flooded, we count requests per hour from each network address and each email, the same way as the home page form. Our server log keeps only the time.",
    );
    expect(off).not.toMatch(/waitlist|when we open/i);
  });

  it("/privacy keeps both request forms 180 days unless the sender becomes a customer (issue #39)", () => {
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    const rows = [...html.matchAll(/<tr><td[^>]*>([^<]*)<\/td><td[^>]*>([^<]*)<\/td><\/tr>/g)].map((m) => [m[1], m[2]]);
    const rule = "180 days from when you send it, unless you become a customer";
    expect(rows).toContainEqual(["A request from the home page form", rule]);
    expect(rows).toContainEqual(["A request from our start form", rule]);
    expect(rows).not.toContainEqual(["A request from the home page form", "Until you ask us to delete it"]);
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
    // Issue #410: on a phone each cell stacks under its column name, so the
    // cell carries that name and no column is cut off at 320px.
    expect(html).toMatch(/<td data-label="Cookie"><code>nl_account_session<\/code><\/td>/);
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
    // The inbox is proven live since #134; the files still spell the contact out rather than lean on the token.
    expect(CONTACT_INBOX_LIVE).toBe(true);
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
    // Committed on since #134: the default fills the token. The off branch is still checked by injecting null.
    expect(CONTACT_INBOX_LIVE).toBe(true);
    const FINAL_WITH_INBOX = "# Privacy\n\n## Contact\n\nThe North Consulting LLC\n" + INBOX_TOKEN + "\n";
    expect(legalProblems(FINAL_WITH_INBOX)).toEqual([]);
    expect(resolveLegal(FINAL_WITH_INBOX)).toBe(resolveLegal(FINAL_WITH_INBOX, CONTACT_INBOX));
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

  it("terms section 1 sells all three plans at their prices and no longer lists the photo link", () => {
    const section1 = DRAFTS.terms.slice(DRAFTS.terms.indexOf("## 1."), DRAFTS.terms.indexOf("## 2."));
    expect(section1).toContain(
      "Foundation is for sale today. Growth and Command are not for sale yet. Foundation is $149 a month, Growth is $299 a month, and Command is $549 a month.",
    );
    expect(section1).toContain("When you pay for Foundation, you get:");
    expect(section1).toContain("When you pay for Growth, you get everything in Foundation, plus more pages and more changes each month.");
    expect(section1).toContain("When you pay for Command, our largest plan, you get everything in Growth, plus more pages and more changes each month.");
    expect(section1).not.toMatch(/coming soon|cannot buy|open for sale/i);
    expect(section1).not.toMatch(/any plan|All three plans include/);
    // Issue #53: the photo link came off Foundation, so Terms drops its Coming line with it.
    expect(section1).not.toContain("A link to add photos from your phone.");
    expect(section1.split("Coming, not included yet:")).toHaveLength(1);
    for (const price of ["| Foundation | $149 a month |", "| Growth | $299 a month |", "| Command | $549 a month |"]) {
      expect(DRAFTS.terms).toContain(price);
    }
  });

  it("terms section 1 points to the unbuilt list by a heading the public pricing questions actually show", () => {
    const section1 = DRAFTS.terms.slice(DRAFTS.terms.indexOf("## 1."), DRAFTS.terms.indexOf("## 2."));
    // The site no longer prints a "Coming, not included yet." list; Terms named it anyway.
    expect(section1).not.toMatch(/Coming, not included yet|on a Coming line/);
    const named = /Our website lists them under "([^"]+)"/.exec(section1)?.[1];
    expect(named, "Terms names where the unbuilt list is").toBeDefined();
    expect(pricingFaq(FEATURE_CONDITIONS).map((f) => f.q)).toContain(named);
  });
});

/**
 * Issue #53: a line true only on one side of a launch switch sits in a
 * conditional block, so the pages never say "test mode" once billing is live
 * or "waitlist" once /start is.
 */
describe("issue #53: the legal pages' conditional blocks", () => {
  const OFF = { start_form_live: false, billing_live: false, resend_live: false, lead_capture_live: false } as const;
  const ON = { start_form_live: true, billing_live: true, resend_live: true, lead_capture_live: true } as const;

  it("keeps a block on its side of the switch and drops the marker lines", () => {
    const md = "a\n\n<!-- if billing_live -->\nlive\n<!-- end if -->\n\n<!-- if not billing_live -->\ntest\n<!-- end if -->\n\nb\n";
    expect(resolveBlocks(md, OFF)).toBe("a\n\ntest\n\nb\n");
    expect(resolveBlocks(md, { ...OFF, billing_live: true })).toBe("a\n\nlive\n\nb\n");
    expect(legalProblems(md)).toEqual([]);
  });

  it("refuses an unknown condition, a nested or unclosed block, a stray end and any other comment", () => {
    expect(legalProblems("<!-- if lead_capture -->\nx\n<!-- end if -->\n")).toContain("unknown condition lead_capture");
    expect(legalProblems("<!-- if billing_live -->\n<!-- if start_form_live -->\n<!-- end if -->\n")).toContain(
      "a conditional block opens inside another",
    );
    expect(legalProblems("<!-- if billing_live -->\nx\n")).toContain("a conditional block is never closed");
    expect(legalProblems("x\n<!-- end if -->\n")).toContain("an end if with no open block");
    expect(legalProblems("<!-- a note -->\n")).toContain("an HTML comment that is not a conditional block");
  });

  it("today's switches are the committed flag and the billing gate", () => {
    expect(legalConditions({})).toEqual({ start_form_live: true, billing_live: false, resend_live: false, lead_capture_live: true });
    expect(legalConditions({ STRIPE_SECRET_KEY: "sk_test_abc" }).billing_live).toBe(false);
    expect(legalConditions({ STRIPE_SECRET_KEY: "sk_live_abc", BILLING_LIVE_ENABLED: "true" }).billing_live).toBe(true);
  });

  it("with both switches on, neither page says test mode or waitlist; with both off, today's lines stay", () => {
    for (const name of ["privacy", "terms"] as const) {
      const on = resolveLegal(DRAFTS[name], CONTACT_INBOX, ON);
      const off = resolveLegal(DRAFTS[name], CONTACT_INBOX, OFF);
      expect(on, name).not.toMatch(/test mode|waitlist|is building|<!--/i);
      expect(off, name).toContain("Billing runs in test mode today. No real card is charged.");
      expect(off, name).not.toContain("<!--");
      expect(legalProblems(DRAFTS[name], CONTACT_INBOX), name).toEqual([]);
    }
    const privacyOn = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, ON);
    expect(privacyOn).toContain("### When you send us the form at /start");
    expect(privacyOn).not.toContain("### When you request your site on our home page");
    expect(privacyOn).not.toContain("when we open");
    const privacyOff = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, OFF);
    expect(privacyOff).toContain("### When you request your site on our home page");
    // Issue #153: neither state says waitlist or "when we open".
    expect(privacyOff).not.toMatch(/waitlist|when we open/i);
    expect(privacyOff).not.toContain("### When you send us the form at /start");
  });

  it("issue #153: Terms section 1 says what is true for each case, in the ladder line's and How it works' words", () => {
    const terms = resolveLegal(DRAFTS.terms, CONTACT_INBOX, ON);
    expect(terms).not.toMatch(/stays at a private link|waitlist|when we open/i);
    for (const line of [LADDER_LINE_PREVIEW, LADDER_LINE_OUTREACH, LADDER_LINE_AFTER]) expect(terms, line).toContain(`\n${line}\n`);
    // The facts are the home page's, word for word.
    const address = "on a customerready.app address, before anyone talks to you.";
    expect(STEP_BUILD.body).toContain(address);
    expect(LADDER_LINE_OUTREACH).toContain(address);
    expect(STEP_LOOK.body).toContain(LADDER_LINE_OUTREACH.slice(LADDER_LINE_OUTREACH.indexOf("The site says"), LADDER_LINE_OUTREACH.indexOf(" If you ask")));
    expect(STEP_LOOK.body).toContain(LADDER_LINE_OUTREACH.slice(LADDER_LINE_OUTREACH.indexOf("If you ask")));
    expect(LADDER_LINE_AFTER).toBe(STEP_AFTER.stays);
    expect(LADDER_LINE.ship).toBe(`${LADDER_LINE_PREVIEW} ${LADDER_LINE_OUTREACH} ${LADDER_LINE_AFTER}`);
    // Privacy says the same of the preview built for a business that did not ask.
    const privacy = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, OFF);
    expect(privacy).not.toContain("That preview is private.");
    expect(privacy).not.toContain("Only someone with its link can see it.");
    expect(privacy).toContain(
      "We may publish that preview on a customerready.app address, before anyone at the business talks to us. The site says the business has not reviewed it, and search engines are told not to list it. If the business asks us to take it down, we aim to do that within 5 business days of confirming the request is from the business.",
    );
    // The private preview wording stays: it is true of the link before you pay.
    expect(terms).toContain("show them on your website and its private preview");
  });

  it("issue #83: the processor table names Resend only in the release that sends through it; until then Google is the sender", () => {
    const resendRows = [
      "| Google | Hosts our support mailbox, where replies to our email arrive |",
      "| Resend | Sends our account email, including sign-in links |",
      "| Email providers | Send our other email, from addresses kept separate from our account email |",
    ];
    const googleRows = ["| Google | Sends our email, including sign-in links |", "| Email providers | Send email about your account and our service |"];
    const base = { start_form_live: true, billing_live: false, lead_capture_live: false } as const;
    const before = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, { ...base, resend_live: false });
    const after = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, { ...base, resend_live: true });
    for (const row of googleRows) {
      expect(before).toContain(row);
      expect(after).not.toContain(row);
    }
    for (const row of resendRows) {
      expect(before).not.toContain(row);
      expect(after).toContain(row);
    }
    for (const page of [before, after]) expect(page).toContain("| Google | Finds your business listing when you look it up. If you connect your Google Business Profile, holds that profile and receives the changes and replies you approve |");
    expect(after).not.toMatch(/\| Google \| Sends/);
    expect(legalProblems(DRAFTS.privacy)).toEqual([]);
    // Each side still parses as one table: no row is dropped or orphaned.
    for (const page of [before, after]) {
      const table = parseLegal(page).find((b) => b.kind === "table" && b.rows.some((r) => r[0] === "Supabase"));
      expect(table && table.kind === "table" && table.rows.map((r) => r[0])).toEqual(
        page === before
          ? ["Supabase", "Vercel", "Vercel Web Analytics", "Card payment company", "Anthropic", "Google", "Google", "Email providers", "Twilio"]
          : ["Supabase", "Vercel", "Vercel Web Analytics", "Card payment company", "Anthropic", "Google", "Google", "Resend", "Email providers", "Twilio"],
      );
    }
  });

  it("issue #83: resend_live follows the real selector: the switch with a usable key, never the key alone", () => {
    const key = "re_test_fake_key_not_real_0000";
    expect(legalConditions({ RESEND_API_KEY: key }).resend_live).toBe(false);
    expect(legalConditions({ TRANSACTIONAL_EMAIL_PROVIDER: "resend" }).resend_live).toBe(false);
    expect(legalConditions({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: "not-a-key" }).resend_live).toBe(false);
    expect(legalConditions({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: key, NORTHLIGHT_SMTP_FROM: "x@elsewhere.example" }).resend_live).toBe(false);
    expect(legalConditions({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: key }).resend_live).toBe(true);
    // With the env this process runs under (no switch), the rendered page still names Google as the sender.
    const page = renderToStaticMarkup(createElement(PrivacyPage));
    expect(page).toContain("Sends our email, including sign-in links");
    expect(page).not.toContain("Resend");
  });
});

/**
 * ADR-0028 LF8 (docs/03, ruling 2026-11-18): /privacy covers people who send
 * a quote request through a tenant's site, with PV2's fields, PV4's
 * processors and PV7's 180-day and 30-day rule. The section keys on
 * `lead_capture_live`, the code constant itself, so it publishes in the same
 * deploy that lets a form take a request and says nothing while none can.
 */
describe("LF8: /privacy covers quote requesters exactly while forms can take requests", () => {
  const SWITCHES = { start_form_live: true, billing_live: false, resend_live: false } as const;
  const HEADING = "### When you send a quote request through a site we run for a business";
  const ROW_LABEL = "A quote request sent through a site we run for a business";
  const ROW_RULE = `${LEAD_RETENTION_DAYS} days from when you send it, or ${LEAD_RETENTION_AFTER_END_DAYS} days after that business's plan ends, whichever comes first. The business can delete it sooner`;
  // PV2: each field the form can collect, in the words the section uses. A new field fails here until the page names it.
  const FIELD_WORDS: Readonly<Record<LeadFieldKey, string>> = {
    name: "your name",
    phone: "phone number",
    email: "your email",
    message: "what you need",
    town_or_zip: "your town or ZIP code",
    vehicle: "year, make and model",
  };

  it("off: neither the section nor the retention row is on the page; today's page is the on side", () => {
    const off = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, { ...SWITCHES, lead_capture_live: false });
    expect(off).not.toContain(HEADING.slice(4));
    expect(off).not.toContain(ROW_LABEL);
    // Today's page is the on side since issue #259.
    expect(LEAD_CAPTURE_LIVE).toBe(true);
    const html = renderToStaticMarkup(createElement(PrivacyPage));
    expect(html).toContain("quote request");
  });

  it("on: PV2's fields, PV4's processors, PV7's rule and the requester's choices are all there", () => {
    for (const resend_live of [false, true]) {
      const on = resolveLegal(DRAFTS.privacy, CONTACT_INBOX, { ...SWITCHES, resend_live, lead_capture_live: true });
      expect(on).toContain(HEADING);
      expect(Object.keys(FIELD_WORDS).sort()).toEqual(Object.keys(LEAD_FIELD_SPECS).sort());
      for (const words of Object.values(FIELD_WORDS)) expect(on, words).toContain(words);
      expect(on).toContain("The form does not keep your IP address.");
      expect(on).toContain(`is deleted within ${LEAD_THROTTLE_CODE_RETENTION_DAYS} days.`);
      expect(on).toContain("Supabase stores your request and Vercel hosts the site. The company named below as sending our sign-in links also emails your request to the business.");
      // That company is in the table on both sides of the Resend switch.
      expect(on).toMatch(/\| (Google|Resend) \| Sends our (account )?email, including sign-in links \|/);
      expect(on).toContain("We never sell your request or share it with another business.");
      expect(on).toContain(`To see your request or have it deleted, ask the business or write to us at ${CONTACT_INBOX}.`);
      expect(on).toContain("we cannot delete that copy");
      const rows = parseLegal(on).flatMap((b) => (b.kind === "table" ? b.rows : []));
      expect(rows).toContainEqual([ROW_LABEL, ROW_RULE]);
      expect(legalProblems(DRAFTS.privacy)).toEqual([]);
    }
  });

  it("the switching commit also dates both notices: the tenant notice's date is set and /privacy's moves", () => {
    // Vacuous while the switch is off; it fails the commit that flips LEAD_CAPTURE_LIVE without them.
    if (!LEAD_CAPTURE_LIVE) return;
    expect(LEAD_NOTICE_EFFECTIVE_DATE).not.toBeNull();
    expect(DRAFTS.privacy).not.toContain("**Effective date: November 18, 2026**");
  });
});

describe("long addresses wrap with large text on a phone", () => {
  it("paragraphs and list items may break inside an email address", () => {
    expect(LEGAL_CSS).toContain(".legal p,.legal li{overflow-wrap:anywhere}");
  });
});

describe("headings and tables grow with the reader's browser text size", () => {
  it("no text on the legal pages is sized in px", () => {
    expect(LEGAL_CSS).not.toMatch(/font-size:[^;}]*px/);
    const sizes = LEGAL_CSS.match(/--np-h[123]:[^;}]+/g) ?? [];
    expect(sizes).toHaveLength(3);
    for (const size of sizes) expect(size).toMatch(/^--np-h[123]:clamp\([\d.]+rem, [\d.]+rem \+ [\d.]+vw, [\d.]+rem\)$/);
  });
});

/** Issue #64, words approved by Brendan 2026-12-24 and 2026-12-25 (docs/03, amendment 2026-12-25). */
describe("the connected Google Business Profile section", () => {
  const APPROVED = [
    "### If you connect your Google Business Profile",
    "You add CustomerReady as a manager on your profile. We never ask to own it. You can disconnect from your account, or remove us on Google, at any time.",
    "**What we do with it.** Only what you turn on. We can change your phone number, hours and website link to match facts you confirmed, and you approve each change first. We can show your Google reviews on your site. We can draft replies to reviews, and you approve each one before it posts. Drafted replies are on the Command plan. Health practices do not get reviews on their site or drafted replies.",
    "**What we store.** The ID of your profile and location, links to your reviews and map listing, your average rating and review count, and your reviews: the reviewer's name, the rating, the text, the date and any reply. We also store our drafts, the record of the permissions you gave, and a record of the changes we made.",
    "**How long.** While you are connected, we refresh stored reviews once a day. We delete any copy we have not refreshed within 30 days. A draft is deleted with its review. If you disconnect, we delete the stored reviews and totals at once. Turning a feature off deletes the reviews that no other permission still covers. If Google shows something different from what we have for you, we keep a coded fingerprint of it, not the value, for under 30 days. If we could not confirm that a change or reply reached Google, we keep a record of the attempt for up to 30 days. We keep the record of your permissions and of the changes we made, and do not delete it on a schedule.",
    "**Emails about it** do not include review text or reviewer names.",
    "**AI.** Reply drafts come from a fixed template. We do not send your reviews to an AI company.",
    "A published page can go on showing reviews for a few minutes after you turn them off.",
  ].join("\n\n");

  it("is the approved text, word for word, and is on the page", () => {
    const start = DRAFTS.privacy.indexOf("### If you connect your Google Business Profile");
    expect(DRAFTS.privacy.slice(start, DRAFTS.privacy.indexOf("### When you pay")).trim()).toBe(APPROVED);
    expect(renderToStaticMarkup(createElement(PrivacyPage))).toContain("If you connect your Google Business Profile");
  });

  it("its 30 days hold in code: each limit, plus the day until the next daily run, is within them", () => {
    for (const days of [REVIEW_CACHE_DAYS, ATTEMPT_RETENTION_DAYS, WRITE_RETENTION_MS / 86_400_000]) expect(days + 1).toBeLessThanOrEqual(30);
  });
});
