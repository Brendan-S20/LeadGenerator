import { createTransport } from "nodemailer";
import { beforeEach, describe, expect, it } from "vitest";
import { silentEmailLogger } from "@/lib/providers/email/log";
import { liveSmtpEmailFromEnv } from "@/lib/providers/email/select";
import { SMTP_FROM_DISPLAY_NAME, type SmtpReceipt, type SmtpTransport } from "@/lib/providers/email/smtp";
import { runPhotoLinkCli, type PhotoLinkCliDeps, type ProofSender } from "./cli";
import { composeLinkEmail, transactionalPhotoEmailSender, watchedReplyTo, type PhotoEmailMessage } from "./email";
import { isProofTestTenant, PROOF_TEST_TENANT_PREFIX } from "./proof";
import { fixedRandom, photoWorld, type PhotoWorld } from "./testing";

// Issue #66, U2 and U7, proven through the real SMTP adapter with the socket
// replaced: the adapter builds the message with nodemailer's own composer
// (a stream transport, no network), and the tests read the raw headers it
// would hand the SMTP host. No test here opens a socket or sends mail.

const SMTP_ENV = {
  NORTHLIGHT_SMTP_HOST: "smtp.example.test",
  NORTHLIGHT_SMTP_PORT: "465",
  NORTHLIGHT_SMTP_SECURE: "true",
  NORTHLIGHT_SMTP_USER: "sender@customerready.test",
  NORTHLIGHT_SMTP_PASS: "app-pass-NEVER-PRINTED-1234",
  NORTHLIGHT_SMTP_FROM: "sender@customerready.test",
  NORTHLIGHT_REPLY_TO: "support@customerready.test",
} as const;

const OWNER = "owner@alpha-roofing.test";
const PROOF_TO = "proof-inbox@gmail.test";
const TEST_SLUG = `${PROOF_TEST_TENANT_PREFIX}roofing`;
const TOKEN = Buffer.from(new Uint8Array(16).fill(5)).toString("base64url");

let world: PhotoWorld;
let out: string[];
let err: string[];
const io = { out: (l: string) => out.push(l), err: (l: string) => err.push(l) };

/** A nodemailer stream transport: the real MIME composer, the raw message kept, nothing sent. */
function rawTransport(): { transport: SmtpTransport; raw: string[] } {
  const stream = createTransport({ streamTransport: true, buffer: true, newline: "unix" });
  const raw: string[] = [];
  return {
    raw,
    transport: {
      async sendMail(mail) {
        const info = (await stream.sendMail(mail)) as { message: Buffer; messageId: string };
        raw.push(info.message.toString("utf8"));
        return { messageId: info.messageId, accepted: [mail.to], rejected: [] };
      },
    },
  };
}

/** The header block of a raw message, unfolded, as name to value. */
function headersOf(raw: string): Record<string, string> {
  const block = raw.split("\n\n")[0] as string;
  const unfolded = block.replace(/\n[ \t]+/g, " ");
  const headers: Record<string, string> = {};
  for (const line of unfolded.split("\n")) {
    const at = line.indexOf(":");
    headers[line.slice(0, at)] = line.slice(at + 1).trim();
  }
  return headers;
}

function deps(overrides: Partial<PhotoLinkCliDeps> = {}): PhotoLinkCliDeps {
  return {
    backend: "postgres",
    env: {},
    tables: () => world.tables,
    tenant: world.tenant,
    bytes: () => world.bytesStore,
    now: () => world.now,
    random: fixedRandom(5),
    ...overrides,
  };
}

/** The proof sender the script binds, over the raw transport. */
function proofFrom(env: Readonly<Record<string, string | undefined>>, transport: SmtpTransport, handed: PhotoEmailMessage[] = []): () => ProofSender {
  return () => {
    let receipt: SmtpReceipt | null = null;
    const live = liveSmtpEmailFromEnv(env, { transport, logger: silentEmailLogger, onAccepted: (r) => (receipt = r) });
    if (live.status !== "ready") return { status: "refused", reason: live.reason };
    return {
      status: "ready",
      async send(message: PhotoEmailMessage) {
        handed.push(message);
        await live.email.send(message);
        if (!receipt) throw new Error("no receipt");
        return receipt;
      },
    };
  };
}

beforeEach(() => {
  world = photoWorld();
  world.tenants.set(TEST_SLUG, {
    tenantId: "c3333333-3333-4333-8333-333333333333",
    accountId: "acct_cccccccccccccccccccccccc",
    state: "active",
    pack: "trades_replacement",
    business: "CR Test Roofing",
  });
  out = [];
  err = [];
});

describe("U2 and U7 through the live SMTP adapter, on the database path", () => {
  it("the CLI's link email is spec 9.7's recommended email, and its raw Reply-To header is the watched inbox", async () => {
    const { transport, raw } = rawTransport();
    const live = liveSmtpEmailFromEnv(SMTP_ENV, { transport, logger: silentEmailLogger });
    if (live.status !== "ready") throw new Error(live.reason);
    const handed: PhotoEmailMessage[] = [];
    const sender = {
      async send(message: PhotoEmailMessage) {
        handed.push(message);
        await live.email.send(message);
      },
    };
    const code = await runPhotoLinkCli(
      ["alpha-roofing", "--not-a-real-owner"],
      io,
      deps({ linkMail: { sender, replyTo: watchedReplyTo(SMTP_ENV), recipient: async () => OWNER } }),
    );
    expect(code).toBe(0);
    expect(handed).toHaveLength(1);
    expect(handed[0]).toEqual(
      composeLinkEmail({ to: OWNER, replyTo: "support@customerready.test", businessName: "Alpha Roofing", linkUrl: `https://customerready.app/u/${TOKEN}` }),
    );
    expect(raw).toHaveLength(1);
    const headers = headersOf(raw[0]!);
    // The display name is the one constant every transactional send uses (#204: "CustomerReady").
    expect(headers["From"]).toBe(`${SMTP_FROM_DISPLAY_NAME} <sender@customerready.test>`);
    expect(headers["To"]).toBe(OWNER);
    expect(headers["Reply-To"]).toBe("support@customerready.test");
    expect(headers["Subject"]).toBe("Photos for your site");
    // The link is in the message the owner gets and nowhere the operator reads.
    expect(raw[0]).toContain(`/u/${TOKEN}`);
    const printed = [...out, ...err].join("\n");
    expect(printed).not.toContain(TOKEN);
    expect(printed).not.toContain("/u/");
    expect(printed).not.toContain(SMTP_ENV.NORTHLIGHT_SMTP_PASS);
  });

  it("the adapter reports the Message-ID and the headers it handed the transport, and they match the raw message", async () => {
    const { transport, raw } = rawTransport();
    let receipt: SmtpReceipt | null = null;
    const live = liveSmtpEmailFromEnv(SMTP_ENV, { transport, logger: silentEmailLogger, onAccepted: (r) => (receipt = r) });
    if (live.status !== "ready") throw new Error(live.reason);
    await live.email.send(composeLinkEmail({ to: OWNER, replyTo: "support@customerready.test", businessName: "Alpha Roofing", linkUrl: "https://x.test/u/abc" }));
    const headers = headersOf(raw[0]!);
    expect(receipt).toEqual({
      messageId: headers["Message-ID"],
      accepted: 1,
      rejected: 0,
      headers: { from: headers["From"], to: headers["To"], replyTo: headers["Reply-To"], subject: headers["Subject"] },
    });
    expect(JSON.stringify(receipt)).not.toContain("abc");
  });
});

describe("fail closed: no sender, no watched reply-to, nothing minted", () => {
  it("a missing or malformed NORTHLIGHT_REPLY_TO refuses before any link row is written", async () => {
    for (const replyTo of [undefined, "", "not an address", "a@b.test, c@d.test", "Support <support@customerready.test>"]) {
      out = [];
      err = [];
      const env = { ...SMTP_ENV, NORTHLIGHT_REPLY_TO: replyTo };
      const sender = transactionalPhotoEmailSender({ ...env, DATA_BACKEND: "postgres" });
      expect(sender).not.toBeNull();
      const code = await runPhotoLinkCli(["alpha-roofing", "--not-a-real-owner"], io, deps({ linkMail: { sender, replyTo: watchedReplyTo(env), recipient: async () => OWNER } }));
      expect(code, String(replyTo)).toBe(1);
      expect(err.join("\n")).toContain("NORTHLIGHT_REPLY_TO is not set to a watched inbox");
      expect(world.state.requests).toHaveLength(0);
    }
  });

  it("a missing or partial SMTP config gives postgres no sender, and the mint refuses", async () => {
    const partials: Array<Record<string, string | undefined>> = [
      {},
      { NORTHLIGHT_SMTP_HOST: "smtp.example.test" },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_PASS: undefined },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_FROM: "Team <x@y.test>" },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_PORT: "smtp" },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_SECURE: "maybe" },
    ];
    for (const env of partials) {
      out = [];
      err = [];
      const sender = transactionalPhotoEmailSender({ ...env, DATA_BACKEND: "postgres" });
      expect(sender, JSON.stringify(env)).toBeNull();
      const code = await runPhotoLinkCli(["alpha-roofing", "--not-a-real-owner"], io, deps({ linkMail: { sender, replyTo: "support@customerready.test", recipient: async () => OWNER } }));
      expect(code).toBe(1);
      expect(err.join("\n")).toContain("no live transactional sender carries the link email");
      expect(world.state.requests).toHaveLength(0);
    }
  });

  it("liveSmtpEmailFromEnv refuses an absent or partial SMTP config by name, and never names the password's value", () => {
    const absent = liveSmtpEmailFromEnv({});
    expect(absent.status).toBe("refused");
    const partial = liveSmtpEmailFromEnv({ ...SMTP_ENV, NORTHLIGHT_SMTP_HOST: undefined });
    expect(partial).toEqual({ status: "refused", reason: "SMTP is partly configured: NORTHLIGHT_SMTP_HOST unset" });
    const malformed = liveSmtpEmailFromEnv({ ...SMTP_ENV, NORTHLIGHT_SMTP_PORT: "x" });
    expect(malformed.status === "refused" && malformed.reason).not.toContain(SMTP_ENV.NORTHLIGHT_SMTP_PASS);
  });

  it("liveSmtpEmailFromEnv proves only the sender production would use: it refuses unless TRANSACTIONAL_EMAIL_PROVIDER selects smtp", () => {
    expect(liveSmtpEmailFromEnv({ ...SMTP_ENV, TRANSACTIONAL_EMAIL_PROVIDER: "" }).status).toBe("ready");
    expect(liveSmtpEmailFromEnv({ ...SMTP_ENV, TRANSACTIONAL_EMAIL_PROVIDER: "SMTP" }).status).toBe("ready");
    expect(liveSmtpEmailFromEnv({ ...SMTP_ENV, TRANSACTIONAL_EMAIL_PROVIDER: "resend" })).toEqual({
      status: "refused",
      reason: "TRANSACTIONAL_EMAIL_PROVIDER selects resend, not smtp, and this proof sends through SMTP only",
    });
    expect(liveSmtpEmailFromEnv({ ...SMTP_ENV, TRANSACTIONAL_EMAIL_PROVIDER: "sendgrid" }).status).toBe("refused");
  });
});

describe("--send-proof: one photo-link email to an operator's test inbox, for a test tenant only", () => {
  const proofArgs = (slug = TEST_SLUG, to = PROOF_TO) => [slug, "--send-proof", "--to", to];

  it("sends exactly one 9.7 email through the live sender and prints the Message-ID and the exact headers, never the link or a secret", async () => {
    const { transport, raw } = rawTransport();
    const env = { ...SMTP_ENV };
    const handed: PhotoEmailMessage[] = [];
    const code = await runPhotoLinkCli(proofArgs(), io, deps({ env, proof: proofFrom(env, transport, handed) }));
    expect(code).toBe(0);
    expect(raw).toHaveLength(1);
    const headers = headersOf(raw[0]!);
    expect(headers["Reply-To"]).toBe("support@customerready.test");
    expect(headers["To"]).toBe(PROOF_TO);
    expect(out).toEqual([
      `minted    1 link for ${TEST_SLUG}; 0 older open links superseded`,
      `proof     sent 1 photo-link email for ${TEST_SLUG} through the live SMTP sender; the server accepted 1 recipient, rejected 0`,
      "headers   paste these on issue #66 with the received copy's headers:",
      `Message-ID: ${headers["Message-ID"]}`,
      `From: ${headers["From"]}`,
      `To: ${headers["To"]}`,
      `Reply-To: ${headers["Reply-To"]}`,
      `Subject: ${headers["Subject"]}`,
      `link      the link inside is live for ${TEST_SLUG} and was not printed. Revoke it with --revoke when the proof is done.`,
    ]);
    // The message is spec 9.7's recommended email, word for word, to the operator's inbox.
    expect(handed).toEqual([
      composeLinkEmail({ to: PROOF_TO, replyTo: "support@customerready.test", businessName: "CR Test Roofing", linkUrl: `https://customerready.app/u/${TOKEN}` }),
    ]);
    const printed = [...out, ...err].join("\n");
    expect(printed).not.toContain(TOKEN);
    expect(printed).not.toContain("/u/");
    expect(printed).not.toContain(SMTP_ENV.NORTHLIGHT_SMTP_PASS);
    expect(printed).not.toContain(SMTP_ENV.NORTHLIGHT_SMTP_HOST);
    expect(world.state.requests).toHaveLength(1);
  });

  it("refuses a tenant not marked test, before any sender is built or link minted", async () => {
    let built = 0;
    const proof = () => {
      built += 1;
      return { status: "refused", reason: "unused" } as const;
    };
    expect(await runPhotoLinkCli(proofArgs("alpha-roofing"), io, deps({ env: SMTP_ENV, proof }))).toBe(1);
    expect(err.join("\n")).toContain(`only for a test tenant (a slug that starts with ${PROOF_TEST_TENANT_PREFIX})`);
    expect(built).toBe(0);
    expect(world.state.requests).toHaveLength(0);
  });

  it("refuses a made-up sample slug even with the test prefix rule, and the test marker is a prefix, not a substring", () => {
    expect(isProofTestTenant(TEST_SLUG)).toBe(true);
    expect(isProofTestTenant("alpha-roofing")).toBe(false);
    expect(isProofTestTenant("roofing-cr-test-x")).toBe(false);
    expect(isProofTestTenant("cr-testroofing")).toBe(false);
  });

  it("refuses without the live SMTP sender, with no watched reply-to, or with a bad recipient, and mints nothing", async () => {
    const { transport, raw } = rawTransport();
    const cases: Array<{ env: Record<string, string | undefined>; args: string[]; says: string; code: number }> = [
      { env: { ...SMTP_ENV, NORTHLIGHT_SMTP_PASS: undefined }, args: proofArgs(), says: "SMTP is partly configured: NORTHLIGHT_SMTP_PASS unset", code: 1 },
      { env: { NORTHLIGHT_REPLY_TO: SMTP_ENV.NORTHLIGHT_REPLY_TO }, args: proofArgs(), says: "no NORTHLIGHT_SMTP_ variable is set", code: 1 },
      { env: { ...SMTP_ENV, NORTHLIGHT_REPLY_TO: undefined }, args: proofArgs(), says: "NORTHLIGHT_REPLY_TO is not set to a watched inbox", code: 1 },
      { env: { ...SMTP_ENV, NORTHLIGHT_REPLY_TO: "nope" }, args: proofArgs(), says: "NORTHLIGHT_REPLY_TO is not set to a watched inbox", code: 1 },
      { env: SMTP_ENV, args: proofArgs(TEST_SLUG, "not-an-address"), says: "--to must be one plain email address", code: 2 },
      { env: SMTP_ENV, args: [TEST_SLUG, "--send-proof"], says: "--send-proof needs --to", code: 2 },
      { env: SMTP_ENV, args: [TEST_SLUG, "--to", PROOF_TO], says: "--to is only for --send-proof", code: 2 },
      { env: SMTP_ENV, args: [...proofArgs(), "--not-a-real-owner"], says: "--send-proof takes no other verb", code: 2 },
      { env: SMTP_ENV, args: [...proofArgs(), "--revoke"], says: "--send-proof takes no other verb", code: 2 },
    ];
    for (const c of cases) {
      out = [];
      err = [];
      const code = await runPhotoLinkCli(c.args, io, deps({ env: c.env, proof: proofFrom(c.env, transport) }));
      expect(code, c.says).toBe(c.code);
      expect(err.join("\n"), c.says).toContain(c.says);
      expect(world.state.requests, c.says).toHaveLength(0);
    }
    expect(raw).toHaveLength(0);
  });

  it("without the proof wired in the process, exits 3 and mints nothing", async () => {
    expect(await runPhotoLinkCli(proofArgs(), io, deps({ env: SMTP_ENV }))).toBe(3);
    expect(err.join("\n")).toContain("the proof sender is not wired in this process");
    expect(world.state.requests).toHaveLength(0);
  });

  it("a send that fails prints no link, no headers and no secret, and exits 3", async () => {
    const failing: SmtpTransport = {
      async sendMail() {
        throw Object.assign(new Error("535 auth app-pass-NEVER-PRINTED-1234"), { code: "EAUTH", responseCode: 535 });
      },
    };
    const code = await runPhotoLinkCli(proofArgs(), io, deps({ env: SMTP_ENV, proof: proofFrom(SMTP_ENV, failing) }));
    expect(code).toBe(3);
    const printed = [...out, ...err].join("\n");
    expect(printed).toContain("the proof email did not send (unauthorized)");
    expect(printed).not.toContain(TOKEN);
    expect(printed).not.toContain("Reply-To:");
    expect(printed).not.toContain(SMTP_ENV.NORTHLIGHT_SMTP_PASS);
  });

  it("refuses an unclaimed test tenant through the mint, and sends nothing", async () => {
    const { transport, raw } = rawTransport();
    world.tenants.set(`${PROOF_TEST_TENANT_PREFIX}unclaimed`, { tenantId: "d4444444-4444-4444-8444-444444444444", accountId: null, state: "none", pack: "trades_replacement", business: "CR Test Unclaimed" });
    const code = await runPhotoLinkCli(proofArgs(`${PROOF_TEST_TENANT_PREFIX}unclaimed`), io, deps({ env: SMTP_ENV, proof: proofFrom(SMTP_ENV, transport) }));
    expect(code).toBe(1);
    expect(err.join("\n")).toContain("not claimed");
    expect(raw).toHaveLength(0);
  });
});
