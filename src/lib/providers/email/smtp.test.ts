import { createTransport } from "nodemailer";
import { describe, expect, it } from "vitest";
import { withCompanyFooterText } from "@/lib/email-chrome";
import { tierById } from "@/lib/providers/billing";
import { isEmailError } from "./errors";
import { silentEmailLogger, type EmailLogRecord } from "./log";
import type { EmailMessage } from "./templates";
import {
  classifyTransportError,
  readSmtpConfig,
  renderMail,
  smtpTransactionalEmailProvider,
  type SmtpConfig,
  type SmtpMail,
  type SmtpTransport,
} from "./smtp";

const FULL_ENV = {
  NORTHLIGHT_SMTP_HOST: "smtp.gmail.com",
  NORTHLIGHT_SMTP_PORT: "465",
  NORTHLIGHT_SMTP_SECURE: "true",
  NORTHLIGHT_SMTP_USER: "sender@northlight.example",
  NORTHLIGHT_SMTP_PASS: "app-password-1234",
  NORTHLIGHT_SMTP_FROM: "sender@northlight.example",
} as const;

const CONFIG: SmtpConfig = {
  host: "smtp.gmail.com",
  port: 465,
  secure: true,
  user: "sender@northlight.example",
  pass: "app-password-1234",
  from: "sender@northlight.example",
};

/** A transport that captures the mail and delegates MIME building to a real nodemailer json transport. */
function recordingTransport(): { transport: SmtpTransport; sent: Array<Record<string, unknown>>; mails: SmtpMail[] } {
  const json = createTransport({ jsonTransport: true });
  const sent: Array<Record<string, unknown>> = [];
  const mails: SmtpMail[] = [];
  const transport: SmtpTransport = {
    async sendMail(mail) {
      mails.push(mail);
      const info = (await json.sendMail(mail)) as { message: string };
      sent.push(JSON.parse(info.message) as Record<string, unknown>);
      return info;
    },
  };
  return { transport, sent, mails };
}

const PHOTO_SUBJECT = "Photos for your site";
const PHOTO_TEXT = "Hi, here is the link.\n\nhttps://app.example/u/tok_0123456789";

const photoLink = (overrides: Record<string, unknown> = {}): EmailMessage =>
  ({
    to: "owner@alpha.example",
    replyTo: "photos@northlight.example",
    template: "photo_link",
    data: {
      businessName: "Alpha Roofing",
      linkUrl: "https://app.example/u/tok_0123456789",
      subject: PHOTO_SUBJECT,
      text: PHOTO_TEXT,
    },
    ...overrides,
  }) as EmailMessage;

describe("readSmtpConfig", () => {
  it("is absent when no NORTHLIGHT_SMTP_ variable is set", () => {
    expect(readSmtpConfig({}).status).toBe("absent");
    expect(readSmtpConfig({ DATA_BACKEND: "postgres", NORTHLIGHT_OUTBOX_DIR: "/tmp/x" }).status).toBe("absent");
  });

  it("is complete for a fully valid env, and derives secure from the port when the flag is unset", () => {
    const complete = readSmtpConfig(FULL_ENV);
    expect(complete).toEqual({ status: "complete", config: CONFIG });

    const derived = readSmtpConfig({ ...FULL_ENV, NORTHLIGHT_SMTP_SECURE: undefined, NORTHLIGHT_SMTP_PORT: "587" });
    expect(derived.status).toBe("complete");
    if (derived.status === "complete") expect(derived.config.secure).toBe(false);
  });

  it("is invalid, not absent, and never throws, when the config is partial or malformed", () => {
    const cases: Array<Record<string, string | undefined>> = [
      { NORTHLIGHT_SMTP_HOST: "smtp.gmail.com" }, // only one field set
      { ...FULL_ENV, NORTHLIGHT_SMTP_PASS: undefined }, // a required field missing
      { ...FULL_ENV, NORTHLIGHT_SMTP_PORT: "0" },
      { ...FULL_ENV, NORTHLIGHT_SMTP_PORT: "notaport" },
      { ...FULL_ENV, NORTHLIGHT_SMTP_PORT: "70000" },
      { ...FULL_ENV, NORTHLIGHT_SMTP_SECURE: "maybe" },
      { ...FULL_ENV, NORTHLIGHT_SMTP_FROM: "not-an-address" },
      { ...FULL_ENV, NORTHLIGHT_SMTP_FROM: "Sender <sender@northlight.example>" },
    ];
    for (const env of cases) {
      const result = readSmtpConfig(env);
      expect(result.status, JSON.stringify(env)).toBe("invalid");
    }
  });

  it("never puts the password in the reason string of an invalid result", () => {
    const result = readSmtpConfig({ ...FULL_ENV, NORTHLIGHT_SMTP_PORT: "bad" });
    if (result.status === "invalid") expect(result.reason).not.toContain("app-password");
  });
});

describe("renderMail", () => {
  it("passes the photo emails' payload copy through verbatim", () => {
    expect(renderMail(photoLink())).toEqual({ subject: PHOTO_SUBJECT, text: PHOTO_TEXT });
  });

  it("passes a magic link's payload copy through verbatim, the link inside it", () => {
    const rendered = renderMail({
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/signin?token=abc123", expiresAt: new Date("2026-10-01T00:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/signin?token=abc123"}` },
    });
    expect(rendered.text).toBe("Sign in:\n\nhttps://app.example/auth/signin?token=abc123");
    expect(rendered.subject).toBe("Your CustomerReady sign-in link");
  });

  it("marks a test receipt and otherwise passes its payload copy through", () => {
    const rendered = renderMail({
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "receipt",
      data: {
        tenantSlug: "alpha",
        tierName: "Growth",
        amountUsd: tierById("growth").priceUsd,
        paidAt: new Date("2026-09-01T00:00:00.000Z"),
        nextChargeAt: null,
        subject: "Your CustomerReady receipt",
        text: "Thanks. Here's your receipt.",
        test: true,
      },
    });
    expect(rendered.subject).toBe("[TEST] Your CustomerReady receipt");
    expect(rendered.text).toBe("Thanks. Here's your receipt.");
  });
});

describe("smtpTransactionalEmailProvider send", () => {
  it("sends a photo email with the configured from, the message reply-to, and the payload body", async () => {
    const { transport, sent, mails } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger });
    await email.send(photoLink());

    expect(mails).toHaveLength(1);
    expect(mails[0]).toMatchObject({ from: { name: "CustomerReady", address: CONFIG.from }, to: "owner@alpha.example", replyTo: "photos@northlight.example" });
    const wire = sent[0] as { from: { address: string; name: string }; to: Array<{ address: string }>; replyTo: Array<{ address: string }>; subject: string; text: string };
    expect(wire.from.address).toBe("sender@northlight.example");
    // Issue #126: the display name rides in the header; the address is unchanged.
    expect(wire.from.name).toBe("CustomerReady");
    expect(wire.to[0]?.address).toBe("owner@alpha.example");
    expect(wire.replyTo[0]?.address).toBe("photos@northlight.example");
    expect(wire.subject).toBe(PHOTO_SUBJECT);
    expect(wire.text).toBe(withCompanyFooterText(PHOTO_TEXT));
  });

  it("sends a magic link with the support reply-to header (issue #83) and the link in the body", async () => {
    const { transport, mails, sent } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger });
    await email.send({
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/x?token=zzz", expiresAt: new Date("2026-10-01T00:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/x?token=zzz"}` },
    });
    expect(mails[0]?.replyTo).toBe("support@customerready.example");
    expect((sent[0] as { replyTo?: unknown }).replyTo).toEqual([{ address: "support@customerready.example", name: "" }]);
    expect((sent[0] as { text: string }).text).toContain("https://app.example/auth/x?token=zzz");
  });

  it("refuses a photo email with no reply-to, before any transport call (U2)", async () => {
    const { transport, mails } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger });
    const error = await email.send(photoLink({ replyTo: undefined })).then(
      () => null,
      (e: unknown) => e,
    );
    expect(isEmailError(error) && error.kind === "invalid_request").toBe(true);
    expect(mails).toHaveLength(0);
  });

  it("refuses a reply-to smuggled onto the ops alert, the one template that carries none", async () => {
    const { transport, mails } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger, env: { OPS_ALERT_TO: "ops@northlight.example" } });
    const smuggled = {
      to: "ops@northlight.example",
      replyTo: "photos@northlight.example",
      template: "ops_alert",
      data: { kind: "intake_purge_unfinished", checkedAt: new Date(), reason: "failed" },
    } as unknown as EmailMessage;
    await expect(email.send(smuggled)).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    expect(mails).toHaveLength(0);
  });

  it("refuses an unknown template and a recipient with no @, before any transport call", async () => {
    const { transport, mails } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger });
    await expect(
      email.send({ to: "owner@example.com", template: "cold_outreach", data: {} } as unknown as EmailMessage),
    ).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "unknown_template");
    await expect(
      email.send({ to: "no-at-sign", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://a/b", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://a/b"}` } }),
    ).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "invalid_request");
    expect(mails).toHaveLength(0);
  });

  it("retries a transient transport fault with jitter, then succeeds", async () => {
    let calls = 0;
    const delays: number[] = [];
    const transport: SmtpTransport = {
      async sendMail() {
        calls += 1;
        if (calls < 3) throw { code: "ECONNECTION" };
        return { ok: true };
      },
    };
    const email = smtpTransactionalEmailProvider({
      config: CONFIG,
      transport,
      logger: silentEmailLogger,
      maxAttempts: 3,
      sleep: async (ms) => {
        delays.push(ms);
      },
      random: () => 0.5,
    });
    await email.send(photoLink());
    expect(calls).toBe(3);
    expect(delays).toEqual([Math.round(0.5 * 250), Math.round(0.5 * 500)]);
  });

  it("does not retry an unauthorized failure", async () => {
    let calls = 0;
    const transport: SmtpTransport = {
      async sendMail() {
        calls += 1;
        throw { code: "EAUTH", responseCode: 535 };
      },
    };
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: silentEmailLogger, maxAttempts: 3, sleep: async () => {} });
    await expect(email.send(photoLink())).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "unauthorized");
    expect(calls).toBe(1);
  });

  it("times out a transport that never resolves", async () => {
    const transport: SmtpTransport = {
      sendMail() {
        return new Promise(() => {});
      },
    };
    const email = smtpTransactionalEmailProvider({
      config: CONFIG,
      transport,
      logger: silentEmailLogger,
      timeoutMs: 20,
      maxAttempts: 1,
    });
    await expect(email.send(photoLink())).rejects.toSatisfy((e: unknown) => isEmailError(e) && e.kind === "timeout");
  });

  it("logs the domain and outcome, never the address, password, link, or body", async () => {
    const logs: EmailLogRecord[] = [];
    const { transport } = recordingTransport();
    const email = smtpTransactionalEmailProvider({ config: CONFIG, transport, logger: (r) => logs.push(r) });
    await email.send(photoLink());
    expect(logs).toHaveLength(1);
    expect(logs[0]?.outcome).toBe("sent");
    expect(logs[0]?.toDomain).toBe("alpha.example");
    const dumped = JSON.stringify(logs);
    for (const secret of ["owner@alpha.example", "photos@northlight.example", "tok_0123456789", "app-password-1234"]) {
      expect(dumped).not.toContain(secret);
    }
  });
});

describe("classifyTransportError", () => {
  it("maps SMTP and socket failures to a kind and a retry decision", () => {
    expect(classifyTransportError({ name: "TimeoutError" })).toEqual({ kind: "timeout", retryable: true });
    expect(classifyTransportError({ code: "EAUTH", responseCode: 535 })).toEqual({ kind: "unauthorized", retryable: false });
    expect(classifyTransportError({ responseCode: 451 })).toEqual({ kind: "upstream", retryable: true });
    expect(classifyTransportError({ responseCode: 550 })).toEqual({ kind: "invalid_request", retryable: false });
    expect(classifyTransportError({ responseCode: 502 })).toEqual({ kind: "upstream", retryable: false });
    expect(classifyTransportError({ code: "ECONNECTION" })).toEqual({ kind: "transport", retryable: true });
    expect(classifyTransportError(new Error("bare"))).toEqual({ kind: "transport", retryable: true });
  });
});
