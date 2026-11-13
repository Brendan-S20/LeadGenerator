import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SMS_LINES } from "@/app/_lib/legal/tenant";
import * as growth from "@/app/_lib/growth-sms/copy";
import * as client from "./copy";
import { KEYWORDS, keywordOf } from "./keywords";
import { SMS_BODY_MAX } from "@/lib/providers/telephony";
import {
  B5_FORM,
  B6_FORM,
  B6_TEMPLATE_BUSINESS,
  B6_TEMPLATE_ORIGIN,
  campaignPasteMarkdown,
  clientTextBackCampaignPaste,
  OWNER_ACCOUNT_URL,
  OWNER_OPT_IN_SCREENSHOT_FILE,
  OWNER_OPT_IN_SCREENSHOT_URL,
  ownerAlertsCampaignPaste,
  SAMPLE,
} from "./campaign-paste";

const DOC = join(process.cwd(), "docs/legal/sms-campaign-paste.md");
const B5 = ownerAlertsCampaignPaste();
const B6 = clientTextBackCampaignPaste(B6_TEMPLATE_BUSINESS, B6_TEMPLATE_ORIGIN);
const REAL = clientTextBackCampaignPaste("Northern Michigan Heating and Cooling Company", "https://example.test");
const s = { businessName: SAMPLE.business, caller: SAMPLE.caller, time: SAMPLE.time };

describe("the campaign paste text is the shipped strings (issue #12 follow-up 6)", () => {
  it("docs/legal/sms-campaign-paste.md is the module printed, byte for byte", () => {
    expect(readFileSync(DOC, "utf8")).toBe(campaignPasteMarkdown());
  });

  it("B5 samples are the owner alert texts the sender builds", () => {
    expect(B5.samples).toEqual([
      growth.ownerConfirmationText(SAMPLE.business),
      growth.missedCallAlertText(s),
      growth.inboundTextAlertText(s),
      growth.formAlertText({ businessName: SAMPLE.business, time: SAMPLE.time }),
    ]);
    for (const m of B5.samples) expect(m.endsWith(SMS_LINES.HELP_STOP), m).toBe(true);
  });

  it("B5 keyword replies are the owner replies, and the flow quotes the checkbox exactly", () => {
    expect(B5.helpReply).toBe(growth.OWNER_HELP_REPLY);
    expect(B5.stopReply).toBe(growth.OWNER_STOP_REPLY);
    expect(B5.startReply).toBe(growth.OWNER_START_REPLY);
    expect(B5.messageFlow).toContain(`"${growth.OWNER_OPT_IN_CHECKBOX_TEXT}"`);
    expect(B5.messageFlow).toContain(`"${growth.OPT_IN_BUTTON}"`);
    expect(B5.messageFlow).toContain(`"${growth.ownerConfirmationText(SAMPLE.business)}"`);
    expect(B5.messageFlow).toContain(OWNER_ACCOUNT_URL);
    expect(B5.description).toContain(SMS_LINES.ALERTS_FREQUENCY);
  });

  it("B5's flow carries a public screenshot URL, and the file it names is committed", () => {
    expect(B5.messageFlow).toContain(`Screenshot of the opt-in screen: ${OWNER_OPT_IN_SCREENSHOT_URL}`);
    expect(OWNER_OPT_IN_SCREENSHOT_URL).toBe(`https://customerready.app/${OWNER_OPT_IN_SCREENSHOT_FILE.replace(/^public\//, "")}`);
    expect(existsSync(join(process.cwd(), OWNER_OPT_IN_SCREENSHOT_FILE))).toBe(true);
  });

  it("B6's flow quotes the spoken offer and the keypress line, and its samples are the first text and START reply", () => {
    for (const p of [B6, REAL]) {
      const name = p === B6 ? B6_TEMPLATE_BUSINESS : "Northern Michigan Heating and Cooling Company";
      expect(p.messageFlow).toContain(`"${client.missedCallConsentText(name)}"`);
      expect(p.messageFlow).toContain(`"${client.KEYPRESS_SENDING}"`);
      expect(p.samples).toEqual([client.textBackBody(client.suggestedTemplate(name)), client.startReply(name)]);
      expect(p.samples[0]!.endsWith(client.TEXT_BACK_DISCLOSURE)).toBe(true);
      expect(p.helpReply).toBe(client.helpReply(name));
      expect(p.stopReply).toBe(client.stopReply(name));
      expect(p.startReply).toBe(client.startReply(name));
      expect(client.templateProblem(client.suggestedTemplate(name), name)).toBeNull();
    }
    expect(B6.messageFlow).toContain(SMS_LINES.TEXT_BACK_FREQUENCY);
  });

  it("the keyword lists are the ones the B6 inbound handler answers (the B5 inbound is not wired yet: ruling 2026-11-13, F2)", () => {
    for (const p of [B5, B6]) {
      expect(p.helpKeywords).toEqual(KEYWORDS.help);
      expect(p.optOutKeywords).toEqual(KEYWORDS.stop);
      expect(p.optInKeywords).toEqual(KEYWORDS.start);
    }
    for (const w of KEYWORDS.stop) expect(keywordOf(w)).toBe("stop");
    for (const w of KEYWORDS.start) expect(keywordOf(w)).toBe("start");
    for (const w of KEYWORDS.help) expect(keywordOf(w)).toBe("help");
  });

  it("none of the drifted guide wording survives", () => {
    const doc = campaignPasteMarkdown();
    for (const gone of [
      "Reply STOP to stop alerts",
      "Reply STOP to opt out, HELP for help",
      "Reply HELP for help, STOP to opt out",
      "Message frequency varies with the conversation",
      "We sent them your text-back",
      "messages a day",
    ]) {
      expect(doc, gone).not.toContain(gone);
    }
    expect(doc).not.toContain(String.fromCharCode(0x2014));
  });

  it("the form answers: B5 is ACCOUNT_NOTIFICATION by web form, B6 is CUSTOMER_CARE or LOW_VOLUME by keypress, neither age-gated nor lending", () => {
    expect(B5.form).toBe(B5_FORM);
    expect(B6.form).toBe(B6_FORM);
    expect(B5_FORM).toEqual({
      useCase: "ACCOUNT_NOTIFICATION",
      useCaseNote: "The final type and its monthly fee are Brendan's call at the campaign step.",
      optInType: "Web form",
      embeddedLinks: "No",
      embeddedPhoneNumbers: "Yes",
      ageGated: "No",
      directLending: "No",
    });
    expect(B6_FORM).toEqual({
      useCase: "CUSTOMER_CARE or LOW_VOLUME",
      useCaseNote: "To be confirmed at the client campaign step.",
      optInType: "Verbal (keypress on the call)",
      embeddedLinks: "Yes",
      embeddedPhoneNumbers: "Yes",
      ageGated: "No",
      directLending: "No",
    });
    const doc = campaignPasteMarkdown();
    for (const line of ["- Use case: ACCOUNT_NOTIFICATION", "- Use case: CUSTOMER_CARE or LOW_VOLUME", "- Embedded phone numbers: Yes", "- Embedded links: Yes", "- Age-gated content: No", "- Direct lending or loan arrangement: No"]) {
      expect(doc, line).toContain(line);
    }
  });

  it("B5's embedded link and phone answers are what its fixed strings carry; B6 says Yes to both because the owner writes freely", () => {
    const LINK = /https?:\/\/|www\.|\b[a-z0-9-]+\.(?:com|app|net|org|us|biz)\b/i;
    const PHONE = /\(\d{3}\) \d{3}-\d{4}|\+1\d{10}|\b\d{3}[-.]\d{3}[-.]\d{4}\b/;
    expect(B5.form.embeddedLinks).toBe(B5.samples.some((m) => LINK.test(m)) ? "Yes" : "No");
    expect(B5.form.embeddedPhoneNumbers).toBe(B5.samples.some((m) => PHONE.test(m)) ? "Yes" : "No");
    // B6: an owner reply or an edited text-back may carry a link or a number; the answers are pinned as stated.
    expect([REAL.form.embeddedLinks, REAL.form.embeddedPhoneNumbers]).toEqual(["Yes", "Yes"]);
    expect(client.templateProblem("Call Alder Creek Plumbing at (616) 555-0142 or see https://aldercreek.example", "Alder Creek Plumbing")).toBeNull();
    // B5: the missed call and new text alerts carry the caller's number.
    expect(B5.samples.map((m) => PHONE.test(m))).toEqual([false, true, true, false]);
  });

  it("the opt-in flow does not read as forced consent, and makes no quiet-hours claim (S6 as narrowed 2026-11-12)", () => {
    expect(B5.messageFlow).not.toMatch(/\brequired\b/i);
    expect(B5.messageFlow).toContain("an unticked checkbox, which must be ticked to turn alerts on");
    expect(B5.messageFlow).toContain("Texts are not a condition of buying a plan.");
    for (const p of [B5, B6]) expect(`${p.description} ${p.messageFlow}`).not.toMatch(/quiet hours|8 PM|8 AM|night/i);
  });

  it("every sample fits two segments with a long business name", () => {
    for (const m of [...REAL.samples, REAL.helpReply, REAL.stopReply]) expect(m.length).toBeLessThanOrEqual(SMS_BODY_MAX);
  });
});
