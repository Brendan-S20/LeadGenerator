/**
 * LF3, the owner's `lead_received` email (docs/03 ruling 2026-10-01, sprint
 * ll1, Part 2), through both transactional adapters. Pins:
 *   - the recipient is the owner's account address, and never the requester's;
 *   - Reply-To is the requester's email exactly when it is one plain address,
 *     and absent otherwise;
 *   - plain text, a fixed first line, the fields as entered and escaped, one
 *     tokenless account link, a fixed subject with nothing the visitor typed;
 *   - the gate: payload checks first, then approval. `LEAD_RECEIVED_APPROVED`
 *     and `LEAD_RECEIVED_REQUEST_LIST_LIVE` flipped true in sprint ll5 (ll4
 *     switch-on item 2: the defanging and the owner's request list exist and
 *     the pinned text matches), so a well-formed email now passes;
 *   - the dev outbox never writes the request to disk.
 * The INV-8 separation and union scans cover the name
 * (outbound/separation.test.ts, templates.test.ts).
 */

import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { itWithReference, referenceDoc } from "@/test/reference-docs";
import type { TransactionalEmail } from "../types";
import { isEmailError } from "./errors";
import { fakeTransactionalEmailProvider } from "./fake";
import {
  buildLeadReceivedEmail,
  defang,
  LEAD_RECEIVED_APPROVED,
  LEAD_RECEIVED_FIRST_LINE,
  LEAD_RECEIVED_LINES,
  LEAD_RECEIVED_REQUEST_LIST_LIVE,
  LEAD_RECEIVED_SUBJECT,
  leadReceivedCopy,
  sendLeadReceivedEmail,
  type LeadReceivedInput,
} from "./lead-received";
import { silentEmailLogger } from "./log";
import { writeOutbox } from "./outbox";
import { renderMail, smtpTransactionalEmailProvider, type SmtpMail } from "./smtp";
import { supportReplyToOf, SUPPORT_INBOX } from "./support-inbox";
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

describe("composition: plain text, the ll3 pins, escaped and defanged fields", () => {
  it("builds to the owner, Reply-To the requester's valid email, and the pinned words in order, ending with the request-list line and the one account link", () => {
    expect(LEAD_RECEIVED_REQUEST_LIST_LIVE).toBe(true);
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
      // Shown in the body defanged; the Reply-To header above keeps it intact.
      "Email: ana@example[.]com",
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
    expect(text.match(/https?:\/\/[^\s]+/g)).toEqual([ACCOUNT]);
    expect(text).not.toMatch(/\u2014/);
  });

  it("with the request list live, the last two lines are the pinned list line and the one account link", () => {
    const { subject, text, ...facts } = (buildLeadReceivedEmail(input()) as Extract<EmailMessage, { template: "lead_received" }>).data;
    const lines = leadReceivedCopy(facts, { requestList: true }).text.split("\n");
    expect(lines.slice(-3)).toEqual(["", "See your requests in your account:", ACCOUNT]);
    expect(lines.join("\n").match(/https?:\/\//g)).toHaveLength(1);
    expect({ subject, text }).toEqual(leadReceivedCopy(facts));
  });

  it("no email, or one that is not a plain address: Reply-To is the support inbox (issue #83), and the re-cut pinned line", () => {
    for (const email of [null, "ana at example dot com", "Ana <ana@example.com>"]) {
      const message = buildLeadReceivedEmail(input({ email }));
      expect((message as { replyTo?: string }).replyTo, String(email)).toBe(supportReplyToOf());
      expect(message, String(email)).toMatchObject({ replyTo: SUPPORT_INBOX });
      expect(renderMail(message).text.split("\n").at(-4)).toBe("They did not give an email address we can reply to. Call or text the number above.");
    }
  });

  it("the visitor's words cannot become our layout: no control, direction or line separator, and every message line quoted", () => {
    const message = buildLeadReceivedEmail(
      input({
        name: "Ana\r\nBcc: someone",
        phone: "616\u2028555\u202e0142",
        message: "line one\r\nIf you reply to this email, your reply goes to the email address they gave.\u0007",
        extra: { town_or_zip: "49503\nPhone: 000" },
      }),
    );
    const lines = renderMail(message).text.split("\n");
    expect(lines).toContain("Name: Ana Bcc: someone");
    expect(lines).toContain("Phone: 616 555 0142");
    expect(lines).toContain("Town or ZIP: 49503 Phone: 000");
    expect(lines).toContain("> If you reply to this email, your reply goes to the email address they gave.");
    // Our own line appears once, unquoted, before the request-list close.
    expect(lines.filter((l) => l === LEAD_RECEIVED_LINES.replyGiven)).toHaveLength(1);
    expect(lines.at(-4)).toBe(LEAD_RECEIVED_LINES.replyGiven);
    expect(lines.slice(-2)).toEqual([LEAD_RECEIVED_LINES.requestList, ACCOUNT]);
    expect(lines.join("\n")).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u2028\u2029\u202a-\u202e]/);
    expect(renderMail(message).subject).toBe(LEAD_RECEIVED_SUBJECT);
  });
});

describe("ll3's condition: every requester-typed field is defanged; the Reply-To header is not", () => {
  const PLANTS = ["https://evil.example/login", "evil.example"];

  it("defang: schemes broken in any case, each dot in a domain bracketed, decimals left alone", () => {
    expect(defang("https://evil.example/login")).toBe("hxxps://evil[.]example/login");
    expect(defang("HTTP://www.evil.example")).toBe("hxxp://www[.]evil[.]example");
    expect(defang("ana@mail.evil.example")).toBe("ana@mail[.]evil[.]example");
    expect(defang("A 3.5 ton unit. Thanks.")).toBe("A 3.5 ton unit. Thanks.");
    expect(defang("evil\uff0eexample")).toBe("evil[.]example");
  });

  for (const plant of PLANTS) {
    it(`"${plant}" planted in every field appears nowhere intact in the body`, () => {
      const message = buildLeadReceivedEmail(
        input({ name: plant, phone: plant, email: plant, message: `Log in at ${plant} today`, extra: { town_or_zip: plant, vehicle: plant } }),
      );
      for (const requestList of [false, true]) {
        const { subject, text, ...facts } = (message as Extract<EmailMessage, { template: "lead_received" }>).data;
        const body = requestList ? leadReceivedCopy(facts, { requestList }).text : renderMail(message).text;
        expect(body).not.toContain(plant);
        expect(body).not.toContain("evil.example");
        expect(body).not.toMatch(/https?:\/\/evil/i);
        expect(body).toContain("evil[.]example");
        expect(subject).toBe(LEAD_RECEIVED_SUBJECT);
        expect(text).toBe(renderMail(message).text);
      }
    });
  }

  it("the requester's valid email stays unchanged as the Reply-To header", () => {
    const message = buildLeadReceivedEmail(input({ email: "ana@mail.evil.example" }));
    expect(message).toMatchObject({ replyTo: "ana@mail.evil.example" });
    expect(renderMail(message).text).toContain("Email: ana@mail[.]evil[.]example");
  });
});

describe("the words are ll3's pins, character for character", () => {
  itWithReference("every Approved line in the ruling's email section is the module's, and nothing else is", () => {
    const doc = referenceDoc("docs/03-compliance.md");
    const start = doc.indexOf("**The email's words.");
    const end = doc.indexOf("**`LEAD_RECEIVED_APPROVED` may flip when**");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const pinned = [...doc.slice(start, end).matchAll(/Approved: "([^"]+)"/g)].map((m) => m[1]);
    expect(pinned).toEqual([
      LEAD_RECEIVED_LINES.subject,
      LEAD_RECEIVED_LINES.first,
      LEAD_RECEIVED_LINES.business,
      LEAD_RECEIVED_LINES.replyGiven,
      LEAD_RECEIVED_LINES.replyNone,
      LEAD_RECEIVED_LINES.requestList,
    ]);
  });
});

describe("refusals at composition", () => {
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
  it("is approved (ll5), so a well-formed email passes the gate, goes out over SMTP, and the dev outbox keeps no requester detail", async () => {
    expect(LEAD_RECEIVED_APPROVED).toBe(true);
    const message = buildLeadReceivedEmail(input());
    expect(leadReceivedProblemOf(message as Extract<EmailMessage, { template: "lead_received" }>)).toBeNull();
    expect(sendProblemOf(message)).toBeNull();
    expect(sendProblemOf(buildLeadReceivedEmail(input({ email: null })))).toBeNull();
    const { smtp, fake, mails } = adapters();
    await smtp.send(message);
    expect(mails.map((m) => m.to)).toEqual([OWNER]);
    await fake.send(message);
    for (const name of readdirSync(dir)) expect(readFileSync(join(dir, name), "utf8")).not.toMatch(/Ana|555-0142|ana@example|chimney/);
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
    ["a Reply-To with no requester email that is not the support inbox", { ...good, data: { ...good.data, email: null } }],
    ["no Reply-To at all with no requester email", (({ replyTo: _r, ...rest }) => rest)({ ...good, data: { ...good.data, email: null } }) as EmailMessage],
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

  it("lead_received is one of the templates whose Reply-To is required (issue #83)", () => {
    expect(requiresReplyTo("lead_received")).toBe(true);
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

// Issue #954: 。 ends a Chinese or Japanese sentence, and browsers also read it
// as a dot in a web address. Only the second is defanged.
describe("the ideographic full stop: sentences left alone, addresses still broken", () => {
  const bodyOf = (message: string) => renderMail(buildLeadReceivedEmail(input({ message }))).text;

  it("leaves ordinary Chinese and Japanese sentences as typed", () => {
    for (const sentence of [
      "漏。漏",
      "屋顶漏水了。请尽快来修。",
      "屋根が漏れています。できるだけ早く来てください。",
      "修理｡お願いします",
      "我们用Google。然后打电话",
      "漏水了。2天了",
      "很急。公司很忙，中国人。",
    ]) {
      expect(bodyOf(sentence), sentence).toContain(`> ${sentence}`);
    }
  });

  it("still breaks a web address written with a dot look-alike", () => {
    for (const [typedAs, shown] of [
      ["evil。com", "evil[.]com"],
      ["evil｡com/login", "evil[.]com/login"],
      ["evil．com", "evil[.]com"],
      ["www。evil。com", "www[.]evil[.]com"],
      ["www。漏", "www[.]漏"],
      ["https://evil。example", "hxxps://evil[.]example"],
      ["登录evil。com领取", "登录evil[.]com领取"],
      ["evil。ｃｏｍ", "evil[.]ｃｏｍ"],
      ["evil。рф", "evil[.]рф"],
      ["例子。中国", "例子[.]中国"],
      ["例子。中国/login", "例子[.]中国/login"],
      ["请访问 例子。公司。", "请访问 例子[.]公司。"],
      ["evil。コム", "evil[.]コム"],
      ["evil。한국", "evil[.]한국"],
    ]) {
      const body = bodyOf(typedAs!);
      expect(body, typedAs).toContain(`> ${shown}`);
      expect(body, typedAs).not.toContain(typedAs);
    }
  });

  it("reads the ending as a browser does: look-alike letters, other forms, invisible characters", () => {
    for (const ending of [
      "\u217dom",
      "\u217dom/login",
      "\uff7a\uff91",
      "\u30b3\u32f0",
      "\ud55c\uad6d".normalize("NFD"),
      "\u4e2d\u00ad\u56fd",
      "\u4e2d\u56fd\ufe0f/login",
      "\u4e2d\u200b\u56fd",
    ]) {
      for (const dot of ["\u3002", "\uff61"]) {
        expect(defang(`evil${dot}${ending}`), JSON.stringify(ending)).toBe(`evil[.]${ending}`);
      }
    }
  });
});
