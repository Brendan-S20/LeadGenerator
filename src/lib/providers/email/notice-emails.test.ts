/**
 * The three payload-copy notices added in sprint 2026-09-27-ff, end to end
 * through both transactional adapters: the G1 site notice (`site_rebuilt`,
 * ADR-0023 decision 5) and the operator lifecycle notices
 * (`subscription_paused`, `subscription_canceled_by_operator`, ADR-0022
 * decision 6d). What is pinned: the approved words ride through verbatim and
 * the provider adds none (the `[TEST]` subject marker on a test-mode billing
 * notice is the one exception, the receipt's own), every one names the
 * watched reply-to, the fake and SMTP refuse the same malformed messages, and
 * the outbox record carries no more than the payload.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createTransport } from "nodemailer";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { withCompanyFooterText } from "@/lib/email-chrome";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import { silentEmailLogger } from "./log";
import type { OutboxRecord } from "./outbox";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import type { EmailMessage } from "./templates";

const REPLY_TO = "help@customerready.example";
const SITE = "https://alpha-roofing.customerready.app/";
// Stand-ins for the approved wording, which lives in the app's copy module.
const SUBJECT = "Approved subject line";
const TEXT = "Approved first paragraph.\n\nApproved second paragraph.";

const rebuilt = (data: Partial<Extract<EmailMessage, { template: "site_rebuilt" }>["data"]> = {}): EmailMessage => ({
  to: "owner@alpha.example",
  replyTo: REPLY_TO,
  template: "site_rebuilt",
  data: { businessName: "Alpha Roofing", siteUrl: SITE, subject: SUBJECT, text: TEXT, ...data },
});

const paused = (test: boolean): EmailMessage => ({
  to: "owner@alpha.example",
  replyTo: REPLY_TO,
  template: "subscription_paused_by_operator",
  data: {
    businessName: "Alpha Roofing",
    tierName: "Growth",
    reason: "customer_request",
    pausedAt: new Date("2026-09-27T15:00:00.000Z"),
    resumesAt: new Date("2026-11-01T00:00:00.000Z"),
    site: "offline_while_paused",
    subject: SUBJECT,
    text: TEXT,
    test,
  },
});

const canceled = (test: boolean): EmailMessage => ({
  to: "owner@alpha.example",
  replyTo: REPLY_TO,
  template: "subscription_canceled_by_operator",
  data: {
    businessName: "Alpha Roofing",
    tierName: "Growth",
    reason: "customer_request",
    canceledAt: new Date("2026-09-27T15:00:00.000Z"),
    timing: "at_period_end",
    endsAt: new Date("2026-10-27T00:00:00.000Z"),
    site: { case: "stays_up_until", until: new Date("2026-10-27T00:00:00.000Z") },
    subject: SUBJECT,
    text: TEXT,
    test,
  },
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-notice-emails-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function outbox(): OutboxRecord[] {
  return readdirSync(dir)
    .sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as OutboxRecord);
}

function smtp() {
  const json = createTransport({ jsonTransport: true });
  const mails: SmtpMail[] = [];
  const sent: Array<Record<string, unknown>> = [];
  const provider = smtpTransactionalEmailProvider({
    config: { host: "smtp.example", port: 465, secure: true, user: "u@customerready.example", pass: "app-password", from: "hello@customerready.example" },
    logger: silentEmailLogger,
    transport: {
      async sendMail(mail) {
        mails.push(mail);
        const info = (await json.sendMail(mail)) as { message: string };
        sent.push(JSON.parse(info.message) as Record<string, unknown>);
        return info;
      },
    },
    sleep: async () => undefined,
  });
  return { provider, mails, sent };
}

describe("the payload-copy notices render verbatim", () => {
  it("site_rebuilt: the subject and text are the payload's, nothing added, even the marker", () => {
    expect(renderMail(rebuilt())).toEqual({ subject: SUBJECT, text: TEXT });
  });

  it("the lifecycle notices: verbatim, with [TEST] on the subject only for a test-mode change", () => {
    expect(renderMail(paused(false))).toEqual({ subject: SUBJECT, text: TEXT });
    expect(renderMail(canceled(false))).toEqual({ subject: SUBJECT, text: TEXT });
    expect(renderMail(paused(true))).toEqual({ subject: `[TEST] ${SUBJECT}`, text: TEXT });
    expect(renderMail(canceled(true))).toEqual({ subject: `[TEST] ${SUBJECT}`, text: TEXT });
  });
});

describe("through the fake outbox", () => {
  it("each notice is written with its reply-to and exactly its payload", async () => {
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir } });
    await email.send(rebuilt());
    await email.send(paused(true));
    await email.send(canceled(true));
    const records = outbox();
    expect(records.map((r) => r.template).sort()).toEqual(["site_rebuilt", "subscription_canceled_by_operator", "subscription_paused_by_operator"]);
    for (const record of records) {
      expect(record, record.template).toMatchObject({ to: "owner@alpha.example", replyTo: REPLY_TO, marker: "TEST" });
    }
    const site = records.find((r) => r.template === "site_rebuilt")!;
    expect(Object.keys(site.data as object).sort()).toEqual(["businessName", "siteUrl", "subject", "text"]);
    const cancel = records.find((r) => r.template === "subscription_canceled_by_operator")!;
    expect(cancel.data).toEqual({
      businessName: "Alpha Roofing",
      tierName: "Growth",
      reason: "customer_request",
      canceledAt: "2026-09-27T15:00:00.000Z",
      timing: "at_period_end",
      endsAt: "2026-10-27T00:00:00.000Z",
      site: { case: "stays_up_until", until: "2026-10-27T00:00:00.000Z" },
      subject: SUBJECT,
      text: TEXT,
      test: true,
    });
  });
});

describe("over SMTP", () => {
  it("sends the Reply-To header and the payload words", async () => {
    const { provider, mails, sent } = smtp();
    await provider.send(rebuilt());
    await provider.send(canceled(true));
    expect(mails[0]).toEqual({ from: { name: "CustomerReady", address: "hello@customerready.example" }, to: "owner@alpha.example", subject: SUBJECT, text: withCompanyFooterText(TEXT), html: expect.stringContaining("<!doctype html>"), replyTo: REPLY_TO });
    expect(mails[1]!.subject).toBe(`[TEST] ${SUBJECT}`);
    expect(sent[0]!.replyTo).toEqual([{ address: REPLY_TO, name: "" }]);
  });
});

describe("the fake and SMTP refuse the same malformed notices, and send nothing", () => {
  const bad: Array<[string, EmailMessage]> = [
    ["no reply-to", { ...rebuilt(), replyTo: undefined } as unknown as EmailMessage],
    ["a reply-to list", { ...rebuilt(), replyTo: "a@b.example, c@d.example" } as unknown as EmailMessage],
    ["no site link", rebuilt({ siteUrl: "" })],
    ["a site link that is not a web URL", rebuilt({ siteUrl: "javascript:alert(1)" })],
    ["no text", rebuilt({ text: "  " })],
    ["no subject", rebuilt({ subject: "" })],
    ["a two-line subject", rebuilt({ subject: "Line one\r\nBcc: x@y.example" })],
    ["a lifecycle notice without its words", { ...paused(true), data: { businessName: "Alpha", resumesAt: null, test: true } } as unknown as EmailMessage],
    [
      "an operator reason typed as free text",
      { ...canceled(true), data: { ...(canceled(true).data as object), reason: "they asked nicely" } } as unknown as EmailMessage,
    ],
    ["an operator reason missing", { ...paused(true), data: { ...(paused(true).data as object), reason: undefined } } as unknown as EmailMessage],
    // Issue #251: a pause's one branch is offline_while_paused; version 1's "stays_up" is retired, and any other value refuses.
    ["a pause whose site is the retired stays_up", { ...paused(true), data: { ...(paused(true).data as object), site: "stays_up" } } as unknown as EmailMessage],
    ["a pause whose site is some other offline string", { ...paused(true), data: { ...(paused(true).data as object), site: "offline" } } as unknown as EmailMessage],
    ["a pause with no site", { ...paused(true), data: { ...(paused(true).data as object), site: undefined } } as unknown as EmailMessage],
    // Item 3: a cancel's site is one of the approved branches, nothing else.
    ["a cancel whose site case is not approved", { ...canceled(true), data: { ...(canceled(true).data as object), site: { case: "gone" } } } as unknown as EmailMessage],
    ["a cancel whose site is the old pause string", { ...canceled(true), data: { ...(canceled(true).data as object), site: "stays_up" } } as unknown as EmailMessage],
    [
      "a cancel whose takedown has no date",
      { ...canceled(true), data: { ...(canceled(true).data as object), site: { case: "stays_up_until", until: "soon" } } } as unknown as EmailMessage,
    ],
    ["a cancel whose up case carries anything else", { ...canceled(true), data: { ...(canceled(true).data as object), site: { case: "up", until: new Date() } } } as unknown as EmailMessage],
  ];

  for (const [label, message] of bad) {
    it(label, async () => {
      const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir } });
      const { provider, mails } = smtp();
      for (const send of [() => email.send(message), () => provider.send(message)]) {
        const error = await send().then(
          () => null,
          (e: unknown) => e,
        );
        expect(isEmailError(error) && error.kind, label).toBe("invalid_request");
      }
      expect(readdirSync(dir)).toEqual([]);
      expect(mails).toEqual([]);
    });
  }
});

describe("operator cancel site_line branches (INV-28 ruling 2026-09-27 item 3)", () => {
  it("the up case, the one true today, goes through both adapters verbatim; so do the two approved later branches", async () => {
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir } });
    const { provider, mails } = smtp();
    const sites = [{ case: "up" }, { case: "stays_up_until", until: new Date("2026-10-27T00:00:00.000Z") }, { case: "offline_now" }] as const;
    for (const site of sites) {
      const message = { ...canceled(false), data: { ...(canceled(false).data as object), site } } as EmailMessage;
      await email.send(message);
      await provider.send(message);
    }
    expect(outbox().map((r) => (r.data as { site: { case: string } }).site.case).sort()).toEqual(["offline_now", "stays_up_until", "up"]);
    expect(mails.map((m) => m.text)).toEqual([TEXT, TEXT, TEXT].map(withCompanyFooterText));
  });
});
