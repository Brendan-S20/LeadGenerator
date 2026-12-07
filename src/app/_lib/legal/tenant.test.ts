import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LEAD_COPY, noticeEntityLines, privacyNoticeBlocks } from "@/app/_lib/leads/copy";
import { OPERATOR_EMAIL } from "@/app/control/_components/landing-copy";
import { TEXTING_PROGRAM_TENANTS } from "@/lib/compliance/texting";
import {
  ALERTS_MAX_PER_DAY,
  SMS_LINES,
  TENANT_LEGAL_COPY,
  TENANT_LEGAL_EMAIL,
  tenantLegalHtml,
  tenantLegalKindOf,
  tenantLegalPage,
  tenantPrivacyPage,
  tenantTermsPage,
  type TenantLegalInput,
  type TenantLegalPage,
} from "./tenant";

/**
 * Issue #74: the client site's /privacy and /terms, and the texting lines
 * they share with the product's own pages.
 */

const DOCS = {
  privacy: readFileSync(join(process.cwd(), "docs/legal/privacy.md"), "utf8"),
  terms: readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8"),
};

const WITH_PHONE: TenantLegalInput = {
  business: "Alpha Roofing",
  phone: "(616) 555-0142",
  site: "alpha-roofing.customerready.app",
  entityLines: noticeEntityLines(),
  formNotice: null,
  texting: true,
};
const WITHOUT_PHONE: TenantLegalInput = { ...WITH_PHONE, phone: null };

const textOf = (page: TenantLegalPage) =>
  page.blocks.map((b) => (b.kind === "ul" ? b.items.join("\n") : b.text)).join("\n");

describe("the texting lines are the same on every surface", () => {
  it("the alert program's frequency, rates, HELP and STOP are in the product's Privacy and Terms", () => {
    for (const [name, md] of Object.entries(DOCS)) {
      expect(md, name).toContain(SMS_LINES.ALERTS_FREQUENCY);
      expect(md, name).toContain(SMS_LINES.RATES);
      // The product pages bold the two keywords in markdown; the words are SMS_LINES.HELP_STOP's own.
      expect(SMS_LINES.HELP_STOP).toBe("Reply HELP for help. Reply STOP to opt out.");
      expect(md, name).toContain("Reply **HELP** for help. Reply **STOP** to opt out.");
      expect(md, name).toContain(OPERATOR_EMAIL);
    }
    expect(DOCS.terms).toContain(SMS_LINES.CARRIERS);
    expect(SMS_LINES.ALERTS_FREQUENCY).toBe("Up to 20 texts a day.");
    expect(ALERTS_MAX_PER_DAY).toBe(20);
  });

  it("the client pages carry the text-back frequency, rates, HELP and STOP, and the support address", () => {
    for (const input of [WITH_PHONE, WITHOUT_PHONE]) {
      for (const page of [tenantPrivacyPage(input), tenantTermsPage(input)]) {
        const text = textOf(page);
        expect(text).toContain(SMS_LINES.TEXT_BACK_FREQUENCY);
        expect(text).toContain(SMS_LINES.RATES);
        expect(text).toContain(SMS_LINES.HELP_STOP);
        expect(text).toContain(`${OPERATOR_EMAIL}`);
      }
      expect(textOf(tenantTermsPage(input))).toContain(SMS_LINES.CARRIERS);
    }
    expect(TENANT_LEGAL_EMAIL).toBe(`${OPERATOR_EMAIL}`);
  });

  it("no other support address appears on any of the four pages", () => {
    const all = [DOCS.privacy, DOCS.terms, textOf(tenantPrivacyPage(WITH_PHONE)), textOf(tenantTermsPage(WITH_PHONE))].join("\n");
    for (const m of all.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]+/g)) expect(m[0]).toBe(OPERATOR_EMAIL);
  });
});

describe("the product's Privacy (issue #74 items 1 to 4)", () => {
  const md = DOCS.privacy;
  it("says mobile numbers and text opt-ins are never shared for marketing, in the short version and beside the processors", () => {
    expect(md).toContain("- We never share your mobile number or your agreement to get texts for anyone's marketing.");
    expect(md).toContain(
      "We never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions. The only companies that see them are the ones that deliver our texts and calls, listed above, and only to deliver them.",
    );
  });

  it("has a texts and calls section, Twilio among the processors, and the approved retention rows", () => {
    expect(md).toContain("### Texts and calls");
    expect(md).toContain("only after you tick the box that asks");
    expect(md).toContain("| Twilio | Runs the phone numbers on our sites, connects calls, and sends and receives texts |");
    expect(md).toContain("This section covers the texts CustomerReady sends you and the phone numbers on our sites.");
    // Issue #12 follow-up 1 (Brendan, Nov 11 2026): no launch qualifier before the A2P brand is
    // submitted; the carriers reject terms that say the program is not available (error 30932).
    expect(md).not.toMatch(/not available yet|When texts and calls launch/);
    expect(md).toContain("| Call logs (time, length, caller number, answered or missed) | 2 years, or until you ask us to delete your account |");
    expect(md).toContain("| Call recordings, only if you turned recording on | 90 days |");
    expect(md).toContain("| Texts sent and received through your site's number | 2 years, or until you ask us to delete your account |");
    expect(md).toContain("| Your agreement to get texts, and your opt-out | For good |");
    expect(md).toContain("| The do-not-text list | For good |");
  });
});

describe("the product's Terms (issue #74 item 5)", () => {
  it("has a numbered texts and calls section with the owner's obligations, before Contact", () => {
    const md = DOCS.terms;
    const at = md.indexOf("## 14. Texts and calls");
    expect(at).toBeGreaterThan(-1);
    expect(md.indexOf("## 15. Contact")).toBeGreaterThan(at);
    expect(md).toContain("**Alerts to you.**");
    expect(md).toContain("You do not have to turn on texts to buy any plan.");
    expect(md).toContain("- You do not send marketing or promotions from your site's number.");
    expect(md).toContain("- You do not turn off or work around STOP. Once someone opts out, nobody texts them from that number again.");
    expect(md).toContain("**What we do.**");
    expect(md).toContain("This section applies if you use text alerts or texts from your site's number.");
    expect(md).toContain('How we handle mobile numbers and agreements to get texts is on our Privacy page at customerready.app/privacy, under "Texts and calls".');
    expect(md).not.toContain("not available yet");
    // Sections 1 to 13 keep their numbers, which other copy cites.
    for (const n of [1, 4, 8, 12]) expect(md).toMatch(new RegExp(`^## ${n}\\. `, "m"));
    expect(md).toContain("## 12. Changes to these terms");
  });
});

describe("a client site's /privacy", () => {
  it("is in the business's name, with the non-sharing line, Twilio and the call and text retention", () => {
    const text = textOf(tenantPrivacyPage(WITH_PHONE));
    expect(text).toContain("Privacy for Alpha Roofing");
    expect(text).toContain(
      "Alpha Roofing and CustomerReady never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions.",
    );
    expect(text).toContain("Twilio runs the phone number on this site");
    expect(text).toContain("Call logs (time, length, caller number, answered or missed): 2 years");
    expect(text).toContain("Call recordings, only if Alpha Roofing turned recording on: 90 days.");
    expect(text).toContain("Texts sent and received through this site's number: 2 years");
    expect(text).toContain("Your agreement to get texts, and your opt-out: for good.");
    expect(text).toContain("The do-not-text list: for good.");
    for (const line of noticeEntityLines()) expect(text).toContain(line);
  });

  it("names the business's phone in Contact only when one is on record", () => {
    expect(textOf(tenantPrivacyPage(WITH_PHONE))).toContain("Alpha Roofing: (616) 555-0142");
    const without = textOf(tenantPrivacyPage(WITHOUT_PHONE));
    expect(without).not.toMatch(/^Alpha Roofing: /m);
    expect(without).toContain(`CustomerReady: ${OPERATOR_EMAIL}`);
  });

  it("says nothing about a form while the form is not live, and carries the form notice's sections while it is", () => {
    expect(textOf(tenantPrivacyPage(WITH_PHONE))).not.toContain(TENANT_LEGAL_COPY.PRIVACY_H_FORM);
    const notice = privacyNoticeBlocks({
      business: "Alpha Roofing",
      phone: WITH_PHONE.phone,
      fields: ["name", "phone", "email", "message"],
      inbox: `${OPERATOR_EMAIL}`,
      effectiveDate: "October 27, 2026",
      entityLines: noticeEntityLines(),
    });
    const page = tenantPrivacyPage({ ...WITH_PHONE, formNotice: notice });
    const text = textOf(page);
    expect(text).toContain(TENANT_LEGAL_COPY.PRIVACY_H_FORM);
    expect(text).toContain(LEAD_COPY.NOTICE_H_COLLECTS);
    expect(text).toContain(LEAD_COPY.NOTICE_P3);
    expect(text).not.toContain(LEAD_COPY.NOTICE_TITLE);
    expect(text).not.toContain(LEAD_COPY.NOTICE_H_TRACKING);
    expect(page.blocks.find((b) => b.kind !== "ul" && b.text === LEAD_COPY.NOTICE_H_COLLECTS)?.kind).toBe("h3");
  });
});

describe("while a tenant's texting program is off (every tenant today)", () => {
  const OFF: TenantLegalInput = { ...WITH_PHONE, texting: false };

  it("the committed list of texting tenants is empty", () => {
    expect(TEXTING_PROGRAM_TENANTS.size).toBe(0);
  });

  it("/privacy covers the site alone: no texts, calls, Twilio or call and text retention", () => {
    const text = textOf(tenantPrivacyPage(OFF));
    expect(text).toContain("Privacy for Alpha Roofing");
    expect(text).toContain(TENANT_LEGAL_COPY.PRIVACY_SITE);
    expect(text).toContain("Vercel hosts this site for CustomerReady.");
    expect(text).toContain(`CustomerReady: ${OPERATOR_EMAIL}`);
    for (const absent of ["Twilio", "press 1", "text", "Call logs", "recording", SMS_LINES.HELP_STOP, SMS_LINES.RATES]) expect(text.toLowerCase()).not.toContain(absent.toLowerCase());
  });

  it("/terms has no page", () => {
    expect(tenantLegalPage("terms", OFF)).toBeNull();
    expect(tenantLegalPage("terms", WITH_PHONE)).not.toBeNull();
    expect(tenantLegalPage("privacy", OFF)).not.toBeNull();
  });
});

describe("a client site's /terms", () => {
  it("is the issue's SMS terms in the business's name, with the phone when on record", () => {
    const text = textOf(tenantTermsPage(WITH_PHONE));
    expect(text).toContain("Texts from Alpha Roofing");
    expect(text).toContain("If you call Alpha Roofing and we miss you, you can press 1 to get one text from us at the number you called from.");
    expect(text).toContain(
      "How often depends on the conversation. Msg & data rates may apply. Reply HELP for help. Reply STOP to opt out. Carriers are not liable for delayed or undelivered messages.",
    );
    expect(text).toContain(`Questions: (616) 555-0142, or CustomerReady, which runs this site for Alpha Roofing, at ${OPERATOR_EMAIL}.`);
    expect(text).toContain("Privacy: alpha-roofing.customerready.app/privacy.");
  });

  it("without a phone on record, the question line names CustomerReady only", () => {
    const text = textOf(tenantTermsPage(WITHOUT_PHONE));
    expect(text).toContain(`Questions: CustomerReady, which runs this site for Alpha Roofing, at ${OPERATOR_EMAIL}.`);
    expect(text).not.toContain("Questions: (");
  });
});

describe("house style", () => {
  it("no em or en dash, and no unfilled placeholder, in any client page line", () => {
    for (const line of [...Object.values(TENANT_LEGAL_COPY), ...Object.values(SMS_LINES)]) for (const dash of [0x2014, 0x2013]) expect(line).not.toContain(String.fromCharCode(dash));
    for (const input of [WITH_PHONE, WITHOUT_PHONE]) {
      for (const page of [tenantPrivacyPage(input), tenantTermsPage(input)]) expect(textOf(page)).not.toMatch(/[{}]/);
    }
  });

  it("only /privacy and /terms are legal paths", () => {
    expect(tenantLegalKindOf("/privacy")).toBe("privacy");
    expect(tenantLegalKindOf("/terms")).toBe("terms");
    for (const p of ["/", "/privacy/", "/terms/x", "/contact"]) expect(tenantLegalKindOf(p)).toBeNull();
  });
});

describe("tenantLegalHtml", () => {
  const home = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Alpha Roofing | Home</title>
<meta name="description" content="Roofing.">
<link rel="canonical" href="https://alpha-roofing.customerready.app">
<style>body{}</style>
<script type="application/ld+json">{"@type":"RoofingContractor"}</script>
</head>
<body>
<header><nav aria-label="Main"><a href="/" aria-current="page">Home</a></nav></header>
<main id="main">
<section class="hero"><h1>Roofs</h1></section>
</main>
<aside class="ownerblock" aria-label="A note from CustomerReady"><p>Claim</p></aside>
<footer><p class="legal-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></p></footer>
</body>
</html>`;

  it("puts the page in the site's chrome, sets its head, and drops the hero, structured data and claim block", () => {
    const html = tenantLegalHtml(home, tenantTermsPage(WITH_PHONE), "/terms");
    expect(html).not.toBeNull();
    expect(html).toContain("<title>Text message terms | Alpha Roofing</title>");
    expect(html).toContain('<link rel="canonical" href="https://alpha-roofing.customerready.app/terms">');
    expect(html).toContain('<article class="legal-doc">');
    expect(html).toContain('<a href="/privacy">alpha-roofing.customerready.app/privacy</a>');
    expect(html).toContain('<p class="legal-links">');
    expect(html).not.toContain("Roofs");
    expect(html).not.toContain("application/ld+json");
    expect(html).not.toContain("ownerblock");
    expect(html).not.toContain('aria-current="page"');
  });

  it("escapes the business name", () => {
    const html = tenantLegalHtml(home, tenantPrivacyPage({ ...WITH_PHONE, business: "A&B <Roofing>" }), "/privacy");
    expect(html).toContain("A&amp;B &lt;Roofing&gt;");
    expect(html).not.toContain("<Roofing>");
  });

  it("refuses a document without the renderer's shape", () => {
    expect(tenantLegalHtml("<html><body>x</body></html>", tenantTermsPage(WITH_PHONE), "/terms")).toBeNull();
  });
  it("issue #478: the share tags name this page, not the home page", () => {
    const withShare = home.replace(
      '<link rel="canonical" href="https://alpha-roofing.customerready.app">',
      '<link rel="canonical" href="https://alpha-roofing.customerready.app">\n<meta property="og:type" content="website">\n<meta property="og:title" content="Alpha Roofing | Home">\n<meta property="og:description" content="Roofing.">\n<meta property="og:url" content="https://alpha-roofing.customerready.app">',
    );
    const page = tenantPrivacyPage(WITH_PHONE);
    const html = tenantLegalHtml(withShare, page, "/privacy")!;
    expect(html).toContain('<meta property="og:url" content="https://alpha-roofing.customerready.app/privacy">');
    expect(html).toContain(`<meta property="og:title" content="${page.title.replace(/&/g, "&amp;")}">`);
    expect(html).not.toContain('content="Alpha Roofing | Home"');
    expect(html).not.toContain('<meta property="og:description" content="Roofing.">');
  });
});
