import { describe, expect, it, vi } from "vitest";
import { composeOutbound } from "./compose";
import { silentOutboundLogger } from "./log";
import { readReviewSmtpConfig, smtpOutboundEmailProvider, type ReviewSmtpClient } from "./smtp";
import { OUTBOUND_TEMPLATES } from "./templates";

/** Issue #475: the live outbound transport. No test here opens a socket. */

const ENV = {
  REVIEW_REQUEST_EMAIL_PROVIDER: "smtp",
  REVIEW_REQUEST_SMTP_HOST: "smtp.askreviews.test",
  REVIEW_REQUEST_SMTP_PORT: "587",
  REVIEW_REQUEST_SMTP_USER: "fake-user",
  REVIEW_REQUEST_SMTP_PASS: "fake-pass",
  NORTHLIGHT_SMTP_HOST: "mail.transactional.test",
  NORTHLIGHT_SMTP_USER: "hello@customerready.app",
  NORTHLIGHT_SMTP_PASS: "transactional-pass",
  RESEND_API_KEY: "re_not_a_real_key",
};
const CONFIG = { host: "smtp.askreviews.test", port: 587, user: "fake-user", pass: "fake-pass" };
const PROSPECT = { sample: false };

async function message() {
  const def = OUTBOUND_TEMPLATES.review_request as unknown as { copyStatus: string };
  const before = def.copyStatus;
  def.copyStatus = "approved";
  try {
    return await composeOutbound(
      {
        template: "review_request",
        to: "ann@example.com",
        data: {
          customerName: "Ann",
          businessName: "Vandenberg Roofing",
          reviewUrl: "https://search.google.com/local/writereview?placeid=ChIJN1t_tDeuEmsRUsoyG83frY4",
          businessAddress: "1 Main St, Holland, MI 49423",
          sender: { fromName: "Vandenberg Roofing via CustomerReady", fromAddress: "reviews@send.askreviews.test", replyTo: "owner@vandenberg.example" },
        },
      },
      {
        env: { OUTBOUND_POSTAL_ADDRESS: "The North, PO Box 4417, Grand Rapids, MI 49501" },
        unsubscribeOrigin: "https://customerready.app",
        unsubscribeToken: async () => "fake-unsubscribe-token-0123456789",
      },
    );
  } finally {
    def.copyStatus = before;
  }
}

describe("readReviewSmtpConfig", () => {
  it("is absent unless the switch is set, whatever else is", () => {
    expect(readReviewSmtpConfig({ ...ENV, REVIEW_REQUEST_EMAIL_PROVIDER: "" })).toEqual({ status: "absent" });
  });

  it("is complete with the switch and all four values", () => {
    expect(readReviewSmtpConfig(ENV)).toEqual({ status: "complete", config: CONFIG });
  });

  it.each([
    ["another switch value", { REVIEW_REQUEST_EMAIL_PROVIDER: "resend" }],
    ["no password", { REVIEW_REQUEST_SMTP_PASS: "" }],
    ["a bad port", { REVIEW_REQUEST_SMTP_PORT: "mail" }],
    ["Resend (RS5)", { REVIEW_REQUEST_SMTP_HOST: "smtp.resend.com" }],
    ["Resend with a trailing dot", { REVIEW_REQUEST_SMTP_HOST: "SMTP.Resend.com." }],
    ["Google", { REVIEW_REQUEST_SMTP_HOST: "smtp.gmail.com" }],
    ["the Workspace relay", { REVIEW_REQUEST_SMTP_HOST: "smtp-relay.gmail.com" }],
    ["the transactional host", { REVIEW_REQUEST_SMTP_HOST: "mail.transactional.test" }],
    ["the transactional user", { REVIEW_REQUEST_SMTP_USER: "Hello@customerready.app" }],
    ["the transactional password", { REVIEW_REQUEST_SMTP_PASS: "transactional-pass" }],
    ["the Resend key", { REVIEW_REQUEST_SMTP_PASS: "re_not_a_real_key" }],
  ])("refuses %s", (_label, change) => {
    expect(readReviewSmtpConfig({ ...ENV, ...change }).status).toBe("invalid");
  });
});

describe("smtpOutboundEmailProvider", () => {
  const build = (sendMail: ReviewSmtpClient["sendMail"], suppressed = false) =>
    smtpOutboundEmailProvider(CONFIG, { isSuppressed: async () => suppressed }, { client: { sendMail }, logger: silentOutboundLogger });

  it("is live, and hands one accepted message to the client", async () => {
    const sendMail = vi.fn(async () => ({ messageId: "<1@askreviews.test>" }));
    const provider = build(sendMail);
    expect(provider.live).toBe(true);
    expect(await provider.send({ message: await message(), recipientSource: "owner_customer", prospect: PROSPECT })).toEqual({ sent: true, messageId: "<1@askreviews.test>" });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("never reaches the client for a suppressed address", async () => {
    const sendMail = vi.fn(async () => ({}));
    expect(await build(sendMail, true).send({ message: await message(), recipientSource: "owner_customer", prospect: PROSPECT })).toEqual({ sent: false, reason: "suppressed" });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it.each([
    ["a refused login", { code: "EAUTH", responseCode: 535 }, "unauthorized"],
    ["a timeout", { code: "ETIMEDOUT" }, "timeout"],
    ["a server refusal", { responseCode: 451 }, "upstream"],
    ["a dropped socket", { code: "ESOCKET" }, "transport"],
  ])("tries %s once and keeps the address out of the error", async (_label, fields, kind) => {
    const sendMail = vi.fn(async () => {
      throw Object.assign(new Error("550 ann@example.com rejected"), fields);
    });
    const err = await build(sendMail)
      .send({ message: await message(), recipientSource: "owner_customer", prospect: PROSPECT })
      .then(() => null, (e: Error & { kind: string }) => e);
    expect(err?.kind).toBe(kind);
    expect(err?.message).not.toContain("ann@");
    expect(err?.cause).toBeUndefined();
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it("treats a rejected recipient as a failure", async () => {
    const provider = build(async () => ({ messageId: "<2@x>", rejected: ["ann@example.com"] }));
    await expect(provider.send({ message: await message(), recipientSource: "owner_customer", prospect: PROSPECT })).rejects.toMatchObject({ kind: "upstream" });
  });
});
