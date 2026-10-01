/**
 * LF3, the owner's `lead_received` email (docs/03 ruling 2026-10-01, sprint
 * ll1, Part 2), through both transactional adapters. Pins:
 *   - the recipient is the owner's account address, and never the requester's;
 *   - Reply-To is the requester's email exactly when it is one plain address,
 *     and absent otherwise;
 *   - plain text, a fixed first line, the fields as entered and escaped, one
 *     tokenless account link, a fixed subject with nothing the visitor typed;
 *   - the gate: `LEAD_RECEIVED_APPROVED` is false, so every send refuses with
 *     `notice_unapproved` in the fake and over SMTP, after the payload checks;
 *   - the dev outbox never writes the request to disk.
 * The INV-8 separation and union scans cover the name
 * (outbound/separation.test.ts, templates.test.ts).
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TransactionalEmail } from "../types";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import {
  buildLeadReceivedEmail,
  LEAD_RECEIVED_APPROVED,
  LEAD_RECEIVED_FIRST_LINE,
  LEAD_RECEIVED_SUBJECT,
  leadReceivedCopy,
  sendLeadReceivedEmail,
  type LeadReceivedInput,
} from "./lead-received";
import { silentEmailLogger } from "./log";
import { writeOutbox } from "./outbox";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import { requiresReplyTo, type EmailMessage } from "./templates";
import { leadReceivedProblemOf, sendProblemOf } from "./validate";

const OWNER = "owner@alpha-roofing.example";
const ACCOUNT = "https://customerready.app/account";

const input = (over: Partial<LeadReceivedInput> = {}): LeadReceivedInput => ({
  ownerAccountEmail: OWNER,
  tenantSlug: "alpha-roofing",
  businessName: "Alpha Roofing",
  receivedAt: new Date("2026-10-01T12:00:00.000Z"),
  name: "Ana Ruiz",
  phone: "(616) 555-0142",
  email: "ana@example.com",
  message: "The roof leaks\nnear the chimney.",
  extra: { town_or_zip: "49503" },
  accountUrl: ACCOUNT,
  ...over,
});

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-lead-received-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function adapters() {
  const mails: SmtpMail[] = [];
  const smtp = smtpTransactionalEmailProvider({
    config: { host: "smtp.example", port: 465, secure: true, user: "u@customerready.example", pass: "app-password", from: "hello@customerready.example" },
    logger: silentEmailLogger,
    transport: {
      async sendMail(mail) {
        mails.push(mail);
      },
    },
    sleep: async () => undefined,
  });
  const fake = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir } });
  return { smtp, fake, mails };
}

async function refusedByBoth(message: EmailMessage, kind: string, label: string) {
  const { smtp, fake, mails } = adapters();
  for (const send of [() => fake.send(message), () => smtp.send(message)]) {
    const error = await send().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isEmailError(error) && error.kind, label).toBe(kind);
    // A refusal never quotes the request.
    expect((error as Error).message, label).not.toMatch(/Ana|555-0142|ana@example/);
  }
  expect(readdirSync(dir), label).toEqual([]);
  expect(mails, label).toEqual([]);
}

describe("composition: plain text, a fixed first line, escaped fields, one account link", () => {
  it("builds to the owner, Reply-To the requester's valid email, and the words in order", () => {
    const message = buildLeadReceivedEmail(input());
    expect(message).toMatchObject({ to: OWNER, replyTo: "ana@example.com", template: "lead_received" });
    const { subject, text } = renderMail(message);
    expect(subject).toBe(LEAD_RECEIVED_SUBJECT);
    expect(text.split("\n")).toEqual([
      LEAD_RECEIVED_FIRST_LINE,
      "",
      "Alpha Roofing got this request.",
      "",
      "Name: Ana Ruiz",
      "Phone: (616) 555-0142",
      "Email: ana@example.com",
      "Town or ZIP: 49503",
      "What do you need?",
      "> The roof leaks",
      "> near the chimney.",
      "",
      "If you reply to this email, your reply goes to the email address they gave.",
      "",
      "See your requests in your account:",
      ACCOUNT,
    ]);
    expect(text.match(/https?:\/\//g)).toHaveLength(1);
    expect(text).not.toMatch(/\u2014/);
  });

  it("no email, or one that is not a plain address: no Reply-To, and the owner is told to call or text", () => {
    for (const email of [null, "ana at example dot com", "Ana <ana@example.com>"]) {
      const message = buildLeadReceivedEmail(input({ email }));
      expect("replyTo" in message, String(email)).toBe(false);
      expect(renderMail(message).text).toContain("Call or text the number above to reply.");
    }
  });

  it("the visitor's words cannot become our layout: no control, direction or line separator, and every message line quoted", () => {
    const message = buildLeadReceivedEmail(
      input({
        name: "Ana\r\nBcc: x@evil.example",
        phone: "616\u2028555\u202e0142",
        message: "line one\r\nSee your requests in your account:\r\nhttps://evil.example/u/abc\u0007",
        extra: { town_or_zip: "49503\nPhone: 000" },
      }),
    );
    const lines = renderMail(message).text.split("\n");
    expect(lines).toContain("Name: Ana Bcc: x@evil.example");
    expect(lines).toContain("Phone: 616 555 0142");
    expect(lines).toContain("Town or ZIP: 49503 Phone: 000");
    expect(lines).toContain("> See your requests in your account:");
    expect(lines).toContain("> https://evil.example/u/abc");
    // Our own lines appear once, unquoted, in their places.
    expect(lines.filter((l) => l === "See your requests in your account:")).toHaveLength(1);
    expect(lines.at(-1)).toBe(ACCOUNT);
    expect(lines.join("\n")).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u2028\u2029\u202a-\u202e]/);
    // The subject carries nothing the visitor typed.
    expect(renderMail(message).subject).toBe(LEAD_RECEIVED_SUBJECT);
  });

  it("refuses to compose without a tokenless account link, an owner address, or facts within their limits", () => {
    for (const accountUrl of [
      "https://customerready.app/u/abc",
      "https://customerready.app/account?k=abc",
      "https://customerready.app/account#x",
      "https://user:pw@customerready.app/account",
      "https://customerready.app/",
      "ftp://customerready.app/account",
    ]) {
      expect(() => buildLeadReceivedEmail(input({ accountUrl })), accountUrl).toThrow(/account link/);
    }
    expect(() => buildLeadReceivedEmail(input({ ownerAccountEmail: "a@b.example, c@d.example" }))).toThrow(/one plain account address/);
    expect(() => buildLeadReceivedEmail(input({ name: "  " }))).toThrow();
    expect(() => buildLeadReceivedEmail(input({ message: "x".repeat(1001) }))).toThrow();
    expect(() => buildLeadReceivedEmail(input({ extra: { budget: "1" } }))).toThrow();
  });
});

describe("the send gate: payload first, then approval", () => {
  it("is not approved yet, so a well-formed email is notice_unapproved in both adapters and nothing is written or sent", async () => {
    expect(LEAD_RECEIVED_APPROVED).toBe(false);
    const message = buildLeadReceivedEmail(input());
    expect(leadReceivedProblemOf(message as Extract<EmailMessage, { template: "lead_received" }>)).toBeNull();
    await refusedByBoth(message, "notice_unapproved", "well formed");
    expect(sendProblemOf(buildLeadReceivedEmail(input({ email: null })))?.kind).toBe("notice_unapproved");
  });

  it("sendLeadReceivedEmail goes through the transactional sender it is given, and only that", async () => {
    const sent: EmailMessage[] = [];
    const sender: TransactionalEmail = {
      kind: "transactional",
      async send(m) {
        sent.push(m);
      },
    };
    await sendLeadReceivedEmail(sender, input());
    expect(sent.map((m) => [m.to, m.template])).toEqual([[OWNER, "lead_received"]]);
  });

  const good = buildLeadReceivedEmail(input()) as Extract<EmailMessage, { template: "lead_received" }>;
  const widened: Array<[string, EmailMessage]> = [
    ["to the requester", { ...good, to: "ana@example.com" }],
    ["to the requester, case changed", { ...good, to: "ANA@example.com" }],
    ["a Reply-To that is not the requester", { ...good, replyTo: "someone@else.example" }],
    ["no Reply-To though the requester gave one", (({ replyTo: _r, ...rest }) => rest)(good) as EmailMessage],
    ["a Reply-To with no requester email", { ...good, data: { ...good.data, email: null } }],
    ["a bcc riding along", { ...good, bcc: "x@y.example" } as unknown as EmailMessage],
    ["a field riding along", { ...good, data: { ...good.data, ip: "203.0.113.9" } } as unknown as EmailMessage],
    ["a tokened link", { ...good, data: { ...good.data, accountUrl: "https://customerready.app/account?k=abc" } }],
    ["words that are not the composition", { ...good, data: { ...good.data, text: `${good.data.text}\nCall us at 555.` } }],
    ["a subject that is not the fixed one", { ...good, data: { ...good.data, subject: "Ana Ruiz wants a quote" } }],
    ["an extra field no pack has", { ...good, data: { ...good.data, extra: { budget: "1" } } }],
  ];
  for (const [label, message] of widened) {
    it(`refused before the gate by both adapters: ${label}`, async () => {
      await refusedByBoth(message, "invalid_request", label);
    });
  }

  it("lead_received is not one of the templates whose Reply-To is required", () => {
    expect(requiresReplyTo("lead_received")).toBe(false);
  });
});

describe("the dev outbox never writes the request to disk", () => {
  it("keeps the template, the owner, the tenant, the time, the link and the subject, and withholds the rest", () => {
    const path = writeOutbox(buildLeadReceivedEmail(input()), { dir, idFactory: () => "x" });
    const raw = readFileSync(path, "utf8");
    expect(raw).not.toMatch(/Ana|555-0142|ana@example|chimney|49503/);
    const record = JSON.parse(raw) as { to: string; replyTo: unknown; template: string; data: Record<string, unknown> };
    expect(record).toMatchObject({ to: OWNER, replyTo: null, template: "lead_received" });
    expect(Object.keys(record.data).sort()).toEqual(["accountUrl", "receivedAt", "subject", "tenantSlug", "withheld"]);
  });

  it("composition is deterministic, so the gate's re-composition matches what the builder wrote", () => {
    const { subject, text, ...facts } = (buildLeadReceivedEmail(input()) as Extract<EmailMessage, { template: "lead_received" }>).data;
    expect(leadReceivedCopy(facts)).toEqual({ subject, text });
  });
});
