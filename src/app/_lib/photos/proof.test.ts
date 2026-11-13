import { createTransport } from "nodemailer";
import { beforeEach, describe, expect, it } from "vitest";
import { silentEmailLogger } from "@/lib/providers/email/log";
import { readSmtpConfig, SMTP_FROM_DISPLAY_NAME, smtpTransactionalEmailProvider, type SmtpTransport } from "@/lib/providers/email/smtp";
import { runPhotoLinkCli, type PhotoLinkCliDeps } from "./cli";
import { composeLinkEmail, transactionalPhotoEmailSender, watchedReplyTo, type PhotoEmailMessage } from "./email";
import { fixedRandom, photoWorld, type PhotoWorld } from "./testing";

// Issue #66, U2 and U7, proven through the live SMTP adapter with the socket
// replaced: the adapter builds the message with nodemailer's own composer
// (a stream transport, no network), and the tests read the raw headers it
// would hand the SMTP host. No test here opens a socket or sends mail, and
// nothing in this file or this PR sends a real email (Brendan, 2026-11-12:
// "CR #202: no proof email, drop the commit").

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
        const info = (await stream.sendMail(mail)) as { message: Buffer };
        raw.push(info.message.toString("utf8"));
        return info;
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

beforeEach(() => {
  world = photoWorld();
  out = [];
  err = [];
});

describe("U2 and U7 through the live SMTP adapter, on the database path", () => {
  it("the CLI's link email is spec 9.7's recommended email, and its raw Reply-To header is the watched inbox", async () => {
    const config = readSmtpConfig(SMTP_ENV);
    if (config.status !== "complete") throw new Error(config.status);
    const { transport, raw } = rawTransport();
    const smtp = smtpTransactionalEmailProvider({ config: config.config, env: SMTP_ENV, transport, logger: silentEmailLogger });
    const handed: PhotoEmailMessage[] = [];
    const sender = {
      async send(message: PhotoEmailMessage) {
        handed.push(message);
        await smtp.send(message);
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

  it("there is no send-proof path: the CLI rejects --send-proof and --to as unknown flags and mints nothing", async () => {
    for (const args of [["alpha-roofing", "--send-proof"], ["alpha-roofing", "--to", "someone@gmail.test"]]) {
      err = [];
      expect(await runPhotoLinkCli(args, io, deps())).toBe(2);
      expect(err.join("\n")).toMatch(/unknown flag --(send-proof|to)/);
    }
    expect(world.state.requests).toHaveLength(0);
  });
});
