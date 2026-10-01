/**
 * The `notice_unapproved` branch of the `lead_received` gate, kept covered
 * after the constant flipped true in sprint ll5. This file mocks
 * `LEAD_RECEIVED_APPROVED` false (the shape of `stock-removed-approved.test.ts`,
 * the other way round) and drives the real gate in `./validate.ts` through
 * both adapters: payload checks first, so a malformed email is still named
 * malformed, then the approval, so a well-formed one is refused with
 * `notice_unapproved` and nothing is written or sent.
 */

import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("./lead-received", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./lead-received")>()),
  LEAD_RECEIVED_APPROVED: false,
}));

const { isEmailError } = await import("./errors");
const { fakeTransactionalEmailProvider } = await import("./fake");
const { buildLeadReceivedEmail, LEAD_RECEIVED_APPROVED } = await import("./lead-received");
const { silentEmailLogger } = await import("./log");
const { smtpTransactionalEmailProvider } = await import("./smtp");
const { sendProblemOf } = await import("./validate");
type SmtpMail = import("./smtp").SmtpMail;
type EmailMessage = import("./templates").EmailMessage;

const OWNER = "owner@alpha-roofing.example";

const message = (email: string | null = "ana@example.com"): EmailMessage =>
  buildLeadReceivedEmail({
    ownerAccountEmail: OWNER,
    tenantSlug: "alpha-roofing",
    businessName: "Alpha Roofing",
    receivedAt: new Date("2026-10-01T12:00:00.000Z"),
    name: "Ana Ruiz",
    phone: "(616) 555-0142",
    email,
    message: "The roof leaks.",
    extra: {},
    accountUrl: "https://customerready.app/account",
  });

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-lead-unapproved-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function refusedByBoth(m: EmailMessage, kind: string): Promise<void> {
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
  for (const send of [() => fake.send(m), () => smtp.send(m)]) {
    const error = await send().then(
      () => null,
      (e: unknown) => e,
    );
    expect(isEmailError(error) && error.kind).toBe(kind);
  }
  expect(readdirSync(dir)).toEqual([]);
  expect(mails).toEqual([]);
}

describe("lead_received with the approval forced false", () => {
  it("the mock took: the gate reads false here", () => {
    expect(LEAD_RECEIVED_APPROVED).toBe(false);
  });

  it("a well-formed email is notice_unapproved in both adapters, with or without a Reply-To, and nothing is written or sent", async () => {
    expect(sendProblemOf(message())?.kind).toBe("notice_unapproved");
    expect(sendProblemOf(message(null))?.kind).toBe("notice_unapproved");
    await refusedByBoth(message(), "notice_unapproved");
    await refusedByBoth(message(null), "notice_unapproved");
  });

  it("the payload is checked first: a malformed email is invalid_request even while unapproved", async () => {
    const good = message() as Extract<EmailMessage, { template: "lead_received" }>;
    await refusedByBoth({ ...good, to: "ana@example.com" }, "invalid_request");
    await refusedByBoth({ ...good, data: { ...good.data, text: `${good.data.text}\nCall us.` } }, "invalid_request");
  });
});
