import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FOOTER_ENTITY_LINE } from "@/app/control/_components/landing-copy";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { LEAD_BASE_FIELDS } from "@/lib/schemas/lead";
import { LEAD_COPY } from "@/app/_lib/leads/copy";
import { CLIENT_LEGAL_EFFECTIVE_DATE, clientPrivacyPage, clientTermsPage, type ClientLegalInput } from "./client-pages";
import {
  MAX_ALERT_TEXTS_PER_DAY,
  SMS_ALERT_FREQUENCY_LINE,
  SMS_CARRIER_LINE,
  SMS_HELP_STOP_LINE,
  SMS_RATES_LINE,
  SMS_SUPPORT_EMAIL,
} from "./sms-copy";

/**
 * Issue #74: what Twilio (errors 30932 and 30925, the Messaging Policy) and
 * CTIA (5.1.1, 5.1.3, 5.2.1) look for on the sender's privacy policy and
 * terms, pinned on the product's own pages and on every client site's.
 */

const PRIVACY = readFileSync(join(process.cwd(), "docs/legal/privacy.md"), "utf8");
const TERMS = readFileSync(join(process.cwd(), "docs/legal/terms.md"), "utf8");

const WITH_PHONE: ClientLegalInput = {
  business: "Vandenberg Roofing",
  phone: "(616) 555-0100",
  siteOrigin: "https://vandenberg-roofing.customerready.app",
  formFields: null,
  entityLines: [FOOTER_ENTITY_LINE],
  smsSender: true,
};
const NO_PHONE: ClientLegalInput = { ...WITH_PHONE, phone: null };
const NOT_SENDER: ClientLegalInput = { ...WITH_PHONE, smsSender: false };

/** A registered sender's terms, which always render. */
function terms(input: ClientLegalInput) {
  const page = clientTermsPage(input);
  if (page === null) throw new Error("no terms for a sender");
  return page;
}

describe("the texting lines say the same thing everywhere", () => {
  it("frequency, rates, HELP and STOP, and the support inbox are on /privacy and /terms", () => {
    expect(MAX_ALERT_TEXTS_PER_DAY).toBe(20);
    expect(SMS_SUPPORT_EMAIL).toBe(CONTACT_INBOX);
    for (const [name, md] of [["privacy", PRIVACY], ["terms", TERMS]] as const) {
      for (const line of [SMS_ALERT_FREQUENCY_LINE, SMS_RATES_LINE, SMS_HELP_STOP_LINE, SMS_SUPPORT_EMAIL]) expect(md, `${name}: ${line}`).toContain(line);
    }
    expect(TERMS).toContain(SMS_CARRIER_LINE);
  });

  it("no other daily limit is named anywhere on the two pages", () => {
    for (const md of [PRIVACY, TERMS]) {
      for (const m of md.matchAll(/Up to (\d+) texts? a day/g)) expect(m[1]).toBe(String(MAX_ALERT_TEXTS_PER_DAY));
    }
  });

  it("both client pages carry the rates and HELP/STOP lines and the support inbox, with and without a phone on record", () => {
    for (const input of [WITH_PHONE, NO_PHONE]) {
      for (const page of [clientPrivacyPage(input), terms(input)]) {
        for (const line of [SMS_RATES_LINE, SMS_HELP_STOP_LINE, SMS_SUPPORT_EMAIL]) expect(page.text).toContain(line);
      }
      expect(terms(input).text).toContain(SMS_CARRIER_LINE);
    }
  });
});

describe("/privacy (docs/legal/privacy.md), issue #74 items 1 to 4", () => {
  it("never shares mobile numbers or text agreements for marketing (30932), in the short version and under who handles it", () => {
    expect(PRIVACY).toContain("- We never share your mobile number or your agreement to get texts for anyone's marketing.");
    expect(PRIVACY).toContain(
      "We never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions. The only companies that see them are the ones that deliver our texts and calls, listed above, and only to deliver them.",
    );
    expect(PRIVACY.indexOf("affiliate for its marketing")).toBeGreaterThan(PRIVACY.indexOf("## Who else handles your information"));
  });

  it("has the texts and calls section, after the email sections and before cookies", () => {
    const at = PRIVACY.indexOf("### Texts and calls");
    expect(at).toBeGreaterThan(PRIVACY.indexOf("### Email about our service, if you have not signed up"));
    expect(at).toBeLessThan(PRIVACY.indexOf("## Cookies"));
    const section = PRIVACY.slice(at, PRIVACY.indexOf("## Cookies"));
    expect(section).toContain("only after you tick the box that asks");
    expect(section).toContain("How often: it depends on how many calls and messages your business gets. Up to 20 texts a day.");
    expect(section).toContain("We send one text to confirm you are opted out, and nothing after it.");
    expect(section).toContain("We keep a record of when you agreed, the exact words you agreed to, and when you opted out.");
    expect(section).toContain("Calls are not recorded unless you turn recording on, and then the caller hears a notice first.");
  });

  it("names Twilio among the companies, and keeps the approved call and text periods", () => {
    expect(PRIVACY).toContain("| Twilio | Runs the phone numbers on our sites, connects calls, and sends and receives texts |");
    for (const row of [
      "| Call logs (time, length, caller number, answered or missed) | 2 years, or until you ask us to delete your account |",
      "| Call recordings, only if you turned recording on | 90 days |",
      "| Texts sent and received through your site's number | 2 years, or until you ask us to delete your account |",
      "| Your agreement to get texts, and your opt-out | For good |",
      "| The do-not-text list | For good |",
    ]) {
      expect(PRIVACY).toContain(row);
    }
  });
});

describe("/terms (docs/legal/terms.md), issue #74 item 5", () => {
  const section = TERMS.slice(TERMS.indexOf("## 14. Texts and calls"), TERMS.indexOf("## 15. Contact"));

  it("is section 14, with the contact block moved to 15 and every earlier number unchanged", () => {
    expect(section.length).toBeGreaterThan(0);
    for (let n = 1; n <= 13; n += 1) expect(TERMS).toMatch(new RegExp(`^## ${n}\\. `, "m"));
    expect(TERMS).toContain("## 12. Changes to these terms");
  });

  it("says what the alerts are, that texts are optional, and binds the owner on texts to customers", () => {
    expect(section).toContain("**Alerts to you.**");
    expect(section).toContain("You do not have to turn on texts to buy any plan.");
    expect(section).toContain("- You do not send marketing or promotions from your site's number.");
    expect(section).toContain("- You do not turn off or work around STOP. Once someone opts out, nobody texts them from that number again.");
    expect(section).toContain("- You give us your business's correct legal name, tax ID and contact details");
    expect(section).toContain("We can pause texts from your number if a carrier asks or if these rules are broken.");
  });
});

describe("a client site's /privacy and /terms, issue #74 item 6", () => {
  it("privacy is in the business's name: texts and calls, the non-sharing line, Twilio, the call and text periods", () => {
    const page = clientPrivacyPage(WITH_PHONE);
    expect(page.text).toContain("Privacy for the Vandenberg Roofing website");
    expect(page.text).toContain(
      "Vandenberg Roofing and CustomerReady never share your mobile number, or your agreement to get texts, with any other company or affiliate for its marketing or promotions.",
    );
    expect(page.text).toContain("Twilio runs the phone number, connects calls, and sends and receives texts.");
    expect(page.text).toContain("Call logs (time, length, caller number, answered or missed): 2 years, or sooner if Vandenberg Roofing closes its CustomerReady account");
    expect(page.text).toContain("Call recordings, only if Vandenberg Roofing turned recording on: 90 days");
    expect(page.text).toContain("Texts sent and received through this site's number: 2 years");
    expect(page.text).toContain("Your agreement to get texts, and your opt-out: For good");
    expect(page.text).toContain("The do-not-text list: For good");
    expect(page.text).toContain(FOOTER_ENTITY_LINE);
    expect(page.text).toContain(`This page took effect on ${CLIENT_LEGAL_EFFECTIVE_DATE}.`);
  });

  it("with a phone, both pages give it; without one, neither prints an empty line", () => {
    expect(clientPrivacyPage(WITH_PHONE).text).toContain("Vandenberg Roofing: (616) 555-0100");
    expect(terms(WITH_PHONE).text).toContain(
      `Questions: (616) 555-0100, or CustomerReady, which runs this site for Vandenberg Roofing, at ${CONTACT_INBOX}.`,
    );
    expect(clientPrivacyPage(NO_PHONE).text).not.toContain("Vandenberg Roofing: ");
    expect(terms(NO_PHONE).text).toContain(`Questions: CustomerReady, which runs this site for Vandenberg Roofing, at ${CONTACT_INBOX}.`);
    for (const page of [clientPrivacyPage(NO_PHONE), terms(NO_PHONE)]) {
      expect(page.text).not.toMatch(/null|undefined|\{[a-z ]+\}/);
      expect(page.text).not.toContain("Questions: ,");
    }
  });

  it("terms is the issue's text in the business's name, pointing at this site's own /privacy", () => {
    const page = terms(WITH_PHONE);
    expect(page.text.split("\n")[0]).toBe("Texts from Vandenberg Roofing");
    expect(page.text).toContain("If you call Vandenberg Roofing and we miss you, you can press 1 to get one text from us at the number you called from.");
    expect(page.text).toContain("After that, we text you only in reply, about your request. How often depends on the conversation.");
    expect(page.text).toContain("Privacy: https://vandenberg-roofing.customerready.app/privacy.");
  });

  it("privacy carries the request form's lines only while the form is live", () => {
    expect(clientPrivacyPage(WITH_PHONE).text).not.toContain(LEAD_COPY.NOTICE_P3);
    expect(clientPrivacyPage(WITH_PHONE).text).toContain("The request form on this site is not taking requests right now");
    const live = clientPrivacyPage({ ...WITH_PHONE, formFields: [...LEAD_BASE_FIELDS, "town_or_zip"] }).text;
    expect(live).toContain(LEAD_COPY.NOTICE_P3);
    expect(live).toContain(LEAD_COPY.NOTICE_P5A);
    expect(live).toContain("CustomerReady deletes your request 180 days after you send it");
    expect(live).not.toContain("not taking requests");
  });

  it("each page links the other and home, is noindex, runs no script and escapes the record", () => {
    const odd = { ...WITH_PHONE, business: `Joe's <b>"Roofing"</b> & Sons` };
    const privacy = clientPrivacyPage(odd).html;
    const termsHtml = terms(odd).html;
    expect(privacy).toContain('<a href="/terms">Terms</a>');
    expect(termsHtml).toContain('<a href="/privacy">Privacy</a>');
    for (const html of [privacy, termsHtml]) {
      expect(html).toContain('<a href="/">');
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(html).not.toMatch(/<script/i);
      expect(html).not.toContain("<b>");
      expect(html).toContain("Joe&#39;s &lt;b&gt;&quot;Roofing&quot;&lt;/b&gt; &amp; Sons");
    }
  });

  it("a tenant that is not a registered sender says nothing about texts, calls or Twilio, and has no /terms (compliance F1)", () => {
    const page = clientPrivacyPage(NOT_SENDER);
    expect(page.text).toContain("Privacy for the Vandenberg Roofing website");
    expect(page.text).toContain("Vandenberg Roofing and CustomerReady never share your mobile number");
    expect(page.text).not.toMatch(/Twilio|press 1|STOP|HELP|Call logs|recording|do-not-text|Msg & data/);
    expect(page.html).not.toContain('href="/terms"');
    expect(clientTermsPage(NOT_SENDER)).toBeNull();
  });
});
