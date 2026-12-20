import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { escapeHtml } from "@/lib/email-chrome";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import { renderMail, renderMailHtml, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import { SUPPORT_INBOX } from "./support-inbox";
import { isEmailTemplateName, requiresReplyTo } from "./templates";
import {
  TERMS_CHANGED_LINES,
  TERMS_CHANGED_NOTICE_APPROVED,
  buildTermsChangedEmail,
  formatEffectiveOn,
  isTermsLinkOnly,
  planTermsChangedNotices,
  termsChangedCopy,
  termsChangedProblemOf,
  type TermsChangedFacts,
} from "./terms-changed";
import { sendProblemOf } from "./validate";

/**
 * Issue #194: the existing owner's terms-change email (Terms §12). The words
 * are the pinned lines composed from three facts, the one link is the terms
 * page, and the gate refuses every send while the notice is unapproved. No
 * network: the SMTP provider gets a recorder transport.
 */

const URL_OK = "https://customerready.app/terms";
// 17:00 UTC is noon in Detroit, so the calendar day is unambiguous.
const EFFECTIVE = new Date("2027-02-04T17:00:00.000Z");

function facts(over: Partial<TermsChangedFacts> = {}): TermsChangedFacts {
  return { termsDate: "January 5, 2027", effectiveOn: EFFECTIVE, termsUrl: URL_OK, ...over };
}

const message = () => buildTermsChangedEmail({ ...facts(), ownerAccountEmail: "owner@alpha.test" });

describe("the words", () => {
  it("are exactly the pinned lines, composed from the facts", () => {
    const { subject, text } = termsChangedCopy(facts());
    expect(subject).toBe("The CustomerReady terms are changing");
    expect(text).toBe(
      [
        "We are changing the CustomerReady terms.",
        "",
        "The new terms are dated January 5, 2027.",
        "They apply to you on February 4, 2027.",
        "",
        "Read them here:",
        "https://customerready.app/terms",
        "",
        "If you do not agree, you can cancel before then.",
        "",
        "Reply to this email if you need help.",
      ].join("\n"),
    );
    expect(TERMS_CHANGED_LINES.subject).toBe(subject);
  });

  it("prints the effective day as a Detroit calendar date, no clock time", () => {
    // 03:30 UTC on Feb 5 is still Feb 4 in Detroit.
    expect(formatEffectiveOn(new Date("2027-02-05T03:30:00.000Z"))).toBe("February 4, 2027");
    expect(formatEffectiveOn(EFFECTIVE)).not.toMatch(/:\d\d|AM|PM/);
  });

  it("refuses a bad terms link", () => {
    expect(isTermsLinkOnly(URL_OK)).toBe(true);
    for (const bad of [
      "http://customerready.app/terms",
      "https://customerready.app/terms/",
      "https://customerready.app/terms?x=1",
      "https://customerready.app/terms#top",
      "https://user:pw@customerready.app/terms",
      "https://customerready.app/privacy",
      "https://customerready.app/Terms",
      "not a url",
    ]) {
      expect(isTermsLinkOnly(bad), bad).toBe(false);
      expect(() => termsChangedCopy(facts({ termsUrl: bad })), bad).toThrow(/terms link/);
    }
  });

  it("refuses a terms date that is not one short line", () => {
    for (const bad of ["", " January 5, 2027", "January 5, 2027\nClick here", "Jan 5 <b>", "x".repeat(41)]) {
      expect(() => termsChangedCopy(facts({ termsDate: bad })), bad).toThrow(/terms date/);
    }
    expect(() => termsChangedCopy(facts({ effectiveOn: new Date("nope") }))).toThrow(/day the terms apply/);
  });
});

describe("the message and the gate", () => {
  it("builds a message to the owner with Reply-To the support inbox, and no From or Message-ID", () => {
    const m = message();
    expect(m.template).toBe("terms_changed");
    expect(m.to).toBe("owner@alpha.test");
    expect(m.replyTo).toBe(SUPPORT_INBOX);
    expect(Object.keys(m).sort()).toEqual(["data", "replyTo", "template", "to"]);
    expect(termsChangedProblemOf(m)).toBeNull();
    expect(requiresReplyTo("terms_changed")).toBe(true);
  });

  it("refuses an extra sentence, extra fields, or another Reply-To", () => {
    const m = message();
    const extra = { ...m, data: { ...m.data, text: `${m.data.text}\nPS: visit https://evil.example` } };
    expect(termsChangedProblemOf(extra)).toMatch(/exactly the composed words/);
    const subject = { ...m, data: { ...m.data, subject: "Action required" } };
    expect(termsChangedProblemOf(subject)).toMatch(/exactly the composed words/);
    const field = { ...m, data: { ...m.data, note: "hi" } } as unknown as typeof m;
    expect(termsChangedProblemOf(field)).toMatch(/declared fields/);
    const from = { ...m, from: "x@customerready.app" } as unknown as typeof m;
    expect(termsChangedProblemOf(from)).toMatch(/exactly to, replyTo, template and data/);
    expect(termsChangedProblemOf({ ...m, replyTo: "someone@else.example" })).toMatch(/support inbox/);
    expect(sendProblemOf(extra)).toMatchObject({ kind: "invalid_request" });
  });

  it("sendProblemOf returns notice_unapproved while TERMS_CHANGED_NOTICE_APPROVED is false", () => {
    expect(TERMS_CHANGED_NOTICE_APPROVED).toBe(false);
    expect(sendProblemOf(message())).toMatchObject({ kind: "notice_unapproved" });
  });

  it("the fake and SMTP both refuse it, and SMTP opens nothing", async () => {
    const fake = fakeTransactionalEmailProvider({ logger: silentEmailLogger });
    await expect(fake.send(message())).rejects.toMatchObject({ kind: "notice_unapproved" });
    const mails: SmtpMail[] = [];
    const smtp = smtpTransactionalEmailProvider({
      config: { host: "smtp.example", port: 465, secure: true, user: "u", pass: "p", from: "hello@customerready.example" },
      transport: { sendMail: async (mail) => void mails.push(mail) },
      logger: silentEmailLogger,
      env: {},
    });
    await expect(smtp.send(message())).rejects.toMatchObject({ kind: "notice_unapproved" });
    expect(mails).toEqual([]);
  });

  it("isEmailTemplateName accepts terms_changed", () => {
    expect(isEmailTemplateName("terms_changed")).toBe(true);
    expect(isEmailTemplateName("terms_change")).toBe(false);
  });
});

describe("rendering", () => {
  it("renderMail returns the subject and text verbatim, with no test marker", () => {
    const m = message();
    expect(renderMail(m)).toEqual({ subject: m.data.subject, text: m.data.text });
    expect(renderMail(m).subject).not.toMatch(/TEST/);
  });

  it("renderMailHtml wraps the escaped body in the CustomerReady chrome", () => {
    const m = message();
    const html = renderMailHtml(m);
    expect(html).toMatch(/^<!doctype html>/i);
    expect(html).toContain("CustomerReady");
    expect(html).toContain("a product of The North Consulting");
    for (const line of m.data.text.split("\n").filter(Boolean)) expect(html).toContain(escapeHtml(line));
    expect(html).toContain(escapeHtml(m.data.subject));
  });
});

describe("planTermsChangedNotices (dry run)", () => {
  it("builds one gated message per distinct owner and skips bad or repeated addresses", () => {
    const plan = planTermsChangedNotices(["a@alpha.test", " A@alpha.test ", "not an address", "b@beta.test", ""], facts());
    expect(plan.messages.map((m) => m.to)).toEqual(["a@alpha.test", "b@beta.test"]);
    expect(plan.skipped).toEqual([
      { index: 1, reason: "duplicate" },
      { index: 2, reason: "not_one_plain_address" },
      { index: 4, reason: "not_one_plain_address" },
    ]);
    for (const m of plan.messages) expect(termsChangedProblemOf(m)).toBeNull();
  });

  it("refuses facts that cannot compose the email, before building anything", () => {
    expect(() => planTermsChangedNotices(["a@alpha.test"], facts({ termsUrl: "https://customerready.app/terms?x=1" }))).toThrow(/terms_changed/);
  });

  it("sends nothing: the planned messages are refused by the gate and the outbox stays empty", async () => {
    expect(TERMS_CHANGED_NOTICE_APPROVED).toBe(false);
    const dir = mkdtempSync(join(tmpdir(), "terms-plan-"));
    try {
      const provider = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir } });
      const plan = planTermsChangedNotices(["a@alpha.test", "b@beta.test"], facts());
      for (const m of plan.messages) {
        expect(sendProblemOf(m)?.kind).toBe("notice_unapproved");
        await expect(provider.send(m)).rejects.toMatchObject({ kind: "notice_unapproved" });
      }
      expect(readdirSync(dir)).toHaveLength(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
