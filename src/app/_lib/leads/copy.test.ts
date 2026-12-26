import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { referenceDoc, withReference } from "@/test/reference-docs";
import { FOOTER_ENTITY_LINE } from "@/app/control/_components/landing-copy";
import * as copy from "./copy";

/**
 * Every pinned lead line, character for character (compliance ll2, ll3 and
 * ll3b; "each line marked Approved: is approved verbatim and becomes one
 * constant, imported and never retyped"). Two locks: each constant equals the
 * literal below, and each literal appears in docs/03 on an Approved line,
 * quoted exactly, so neither side can drift from the ruling.
 */

const PINS: ReadonlyArray<readonly [string, string]> = [
  // ll2, LF9: the button and the field labels.
  ["LEAD_BUTTON", "Send Request"],
  ["LABEL_NAME", "Name"],
  ["LABEL_PHONE", "Phone"],
  ["LABEL_EMAIL", "Email (optional)"],
  ["LABEL_MESSAGE", "What do you need? (optional)"],
  ["LABEL_TOWN_OR_ZIP", "Town or ZIP (optional)"],
  ["LABEL_VEHICLE", "Year, make and model (optional)"],
  // ll3: the consent line, the notice link, the inert line, S2.
  ["CONSENT_LINE", "By sending this, you let {business} call, text or email you about this request. CustomerReady runs this site for {business} and uses your details for nothing else."],
  ["NOTICE_LINK", "Privacy notice"],
  ["INERT_LINE", "This form is not taking requests right now."],
  ["SENT_BODY", "Your request is on its way to {business}."],
  // ll3b: inert, sent and not-sent pages.
  ["INERT_CALL_LINE", "To reach {business}, call {phone}."],
  ["SENT_TITLE", "Request sent"],
  ["SENT_URGENT", "If it's urgent, call {business} at {phone}."],
  ["BACK_LINK", "Back to the site"],
  ["NOT_SENT_TITLE", "Request not sent"],
  ["NOT_SENT_BODY", "Your request did not go through."],
  ["NOT_SENT_CALL", "Please call {business} at {phone}."],
  ["NOT_SENT_LATER", "Please go back and try again later."],
  // ll3b: the owner's count.
  ["COUNT_HEADING", "Requests from your website"],
  ["COUNT_NOTE", "These are requests sent through the form on your site. Phone calls are not counted. Weeks start on Monday."],
  ["COUNT_NOT_REQUEST_NOTE", "Requests you mark as not a request are left out."],
  ["COUNT_WEEK_OF", "Week of {date}"],
  ["COUNT_N", "{n} requests"],
  ["COUNT_ONE", "1 request"],
  ["COUNT_ZERO", "0 requests"],
  ["COUNT_EMPTY", "No requests have come in through your form."],
  // ll3b: the tenant-site privacy notice (LF1).
  ["NOTICE_TITLE", "Privacy notice for this site's request form"],
  ["NOTICE_P1", "{business} collects the requests sent through the form on this site. CustomerReady runs this site for {business}."],
  ["NOTICE_H_COLLECTS", "What the form collects"],
  ["NOTICE_P3", "Your name and phone number."],
  ["NOTICE_P4", "Your email and what you need, if you give them."],
  ["NOTICE_P5A", "Your town or ZIP code, if you give it."],
  ["NOTICE_P5B", "The year, make and model you enter, if you give them."],
  ["NOTICE_P6", "Please don't put health details, account numbers or other private details in your message."],
  ["NOTICE_P7", "The form does not keep your IP address. Vercel, which hosts this site, keeps IP addresses in its server logs for a period it sets."],
  ["NOTICE_P7B", "To limit spam, the form keeps a code made from your IP address with a secret key. The code is not stored with your request. It is used only to count how many requests come from the same address in an hour, and it is deleted within {days} days."],
  ["NOTICE_H_WHY", "Why"],
  ["NOTICE_P8", "Your request goes to {business} so they can reply to you about it. CustomerReady stores it, sends it to {business} and counts it for them, and uses it for nothing else."],
  ["NOTICE_H_WHO", "Who gets it"],
  ["NOTICE_P9", "CustomerReady emails your request to {business}, and they can see it in their CustomerReady account."],
  ["NOTICE_P10", "These companies handle it for CustomerReady: Resend sends the email, Google hosts our support mailbox, Supabase stores it, and Vercel hosts the site."],
  ["NOTICE_P11", "CustomerReady never sells your request or shares it with another business. CustomerReady will hand it over if the law requires it."],
  ["NOTICE_H_KEPT", "How long it is kept"],
  ["NOTICE_P12", "CustomerReady deletes your request 180 days after you send it, or 30 days after {business}'s plan with CustomerReady ends, whichever comes first. {business} can delete it sooner."],
  ["NOTICE_P13", "A copy that was already emailed to {business} stays in their inbox. CustomerReady can't delete that copy."],
  ["NOTICE_H_CHOICES", "Your choices"],
  ["NOTICE_P14", "To see your request or have it deleted, ask {business} or write to CustomerReady at {PV1 address}."],
  ["NOTICE_H_TRACKING", "Tracking"],
  ["NOTICE_P15", "No company tracks you across other websites from this site, so a browser's Do Not Track setting changes nothing here."],
  ["NOTICE_H_CHANGES", "Changes"],
  ["NOTICE_P16", "If this notice changes, the new version is posted here with a new date."],
  ["NOTICE_P17", "This notice took effect on {date}."],
  ["NOTICE_CONTACT_BUSINESS", "{business}: {phone}"],
  ["NOTICE_CONTACT_US", "CustomerReady: {PV1 address}"],
];

const DOCS = referenceDoc("docs/03-compliance.md");

describe("pinned lead copy (ll2, ll3, ll3b), character for character", () => {
  for (const [name, text] of PINS) {
    it(name, () => {
      expect((copy.LEAD_COPY as Record<string, string>)[name]).toBe(text);
      // Either `Approved: "<text>"`, or an Approved line with its condition before the colon.
      const approved = DOCS.includes(`Approved: "${text}"`) || DOCS.split("\n").some((l) => /Approved[^"]*: "/.test(l) && l.includes(`: "${text}"`));
      withReference((e) => e(approved, `approved: ${JSON.stringify(text)}`).toBe(true));
    });
  }

  it("the table holds nothing unpinned, and no PENDING placeholder is left", () => {
    expect(Object.keys(copy.LEAD_COPY).sort()).toEqual(PINS.map(([n]) => n).sort());
    const source = readFileSync(join(process.cwd(), "src/app/_lib/leads/copy.ts"), "utf8");
    expect(source).not.toMatch(/PENDING/);
  });

  // Issue #908, LC-N5 to LC-N12: approved by Brendan on Dec 23, 2026.
  it("the not-sent field lines are the approved ones, and docs/03 records each", () => {
    expect(copy.NOT_SENT_FIELD_COPY).toEqual({
      name_missing: "Please go back and enter your name.",
      name_long: "Please go back and shorten your name to 100 characters or fewer.",
      phone: "Please go back and check your phone number.",
      email: "Please go back and check your email address, or leave it blank.",
      message_long: "Please go back and shorten your message to 1,000 characters or fewer.",
      town_long: "Please go back and shorten your town or ZIP to 60 characters or fewer.",
      vehicle_long: "Please go back and shorten your year, make and model to 100 characters or fewer.",
    });
    expect(copy.NOT_SENT_OR_CALL).toBe("Or call {business} at {phone}.");
    withReference((e) => {
      for (const text of [...Object.values(copy.NOT_SENT_FIELD_COPY), copy.NOT_SENT_OR_CALL]) e(DOCS).toContain(`Approved: "${text}"`);
    });
  });

  it("P2 is KK10-E1, imported, never retyped", () => {
    expect(copy.noticeEntityLines(false)).toEqual([FOOTER_ENTITY_LINE]);
    expect(readFileSync(join(process.cwd(), "src/app/_lib/leads/copy.ts"), "utf8")).not.toContain(FOOTER_ENTITY_LINE);
  });

  it("the withdrawn ll2 lines are gone", () => {
    const source = readFileSync(join(process.cwd(), "src/app/_lib/leads/copy.ts"), "utf8");
    for (const gone of ["Your request was sent to", "Your request was not sent.", "Please try again later."]) expect(source).not.toContain(gone);
  });
});

describe("filling the pins", () => {
  it("every pinned label begins with the pipeline's stem, which the rendered gate holds it to", () => {
    expect(copy.LABEL_STEMS_HOLD).toBe(true);
  });

  it("the consent line names the business twice, as rendered", () => {
    expect(copy.consentLine("Vandenberg Roofing")).toBe(
      "By sending this, you let Vandenberg Roofing call, text or email you about this request. CustomerReady runs this site for Vandenberg Roofing and uses your details for nothing else.",
    );
  });

  it("the count lines: 0, 1 and n", () => {
    expect(copy.countLine(0)).toBe("0 requests");
    expect(copy.countLine(1)).toBe("1 request");
    expect(copy.countLine(7)).toBe("7 requests");
  });
});
