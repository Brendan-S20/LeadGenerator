import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RESEND_API_URL, resendTransactionalEmailProvider } from "./resend";
import { SUPPORT_INBOX } from "./support-inbox";
import { transactionalEmailFromEnv, transactionalEmailProviderOf } from "./select";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-email-select-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("transactionalEmailFromEnv", () => {
  it("is null under DATA_BACKEND=postgres with no SMTP env: an outbox file is not delivery to a real customer (INV-2)", () => {
    expect(transactionalEmailFromEnv({ DATA_BACKEND: "postgres" })).toBeNull();
    expect(transactionalEmailFromEnv({ DATA_BACKEND: " postgres " })).toBeNull();
    expect(transactionalEmailFromEnv({ DATA_BACKEND: "postgres", NORTHLIGHT_OUTBOX_DIR: dir })).toBeNull();
  });

  it("is the outbox fake in files mode, writing where NORTHLIGHT_OUTBOX_DIR points", async () => {
    for (const backend of [undefined, "", "files"]) {
      const email = transactionalEmailFromEnv({ DATA_BACKEND: backend, NORTHLIGHT_OUTBOX_DIR: dir });
      expect(email?.kind).toBe("transactional");
    }
    const email = transactionalEmailFromEnv({ NORTHLIGHT_OUTBOX_DIR: dir });
    await email!.send({ to: "owner@example.com", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` } });
    expect(readdirSync(dir)).toHaveLength(1);
  });

  const SMTP_ENV = {
    NORTHLIGHT_SMTP_HOST: "smtp.gmail.com",
    NORTHLIGHT_SMTP_PORT: "465",
    NORTHLIGHT_SMTP_SECURE: "true",
    NORTHLIGHT_SMTP_USER: "sender@northlight.example",
    NORTHLIGHT_SMTP_PASS: "app-password-1234",
    NORTHLIGHT_SMTP_FROM: "sender@northlight.example",
  } as const;

  it("returns the SMTP adapter when the SMTP env is fully present, in any backend, and writes no outbox file", async () => {
    for (const backend of [undefined, "files", "postgres"]) {
      const email = transactionalEmailFromEnv({ ...SMTP_ENV, DATA_BACKEND: backend, NORTHLIGHT_OUTBOX_DIR: dir });
      expect(email?.kind).toBe("transactional");
    }
    // It is the SMTP adapter, not the fake: a send would open a socket, so we
    // only assert it wrote nothing to the outbox directory.
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("is null for a partial or malformed SMTP env, in files mode too, rather than swapping to the fake", () => {
    const partial = [
      { NORTHLIGHT_SMTP_HOST: "smtp.gmail.com" },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_PASS: undefined },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_PORT: "notaport" },
      { ...SMTP_ENV, NORTHLIGHT_SMTP_FROM: "not-an-address" },
    ];
    for (const env of partial) {
      expect(transactionalEmailFromEnv({ ...env, DATA_BACKEND: "files", NORTHLIGHT_OUTBOX_DIR: dir }), JSON.stringify(env)).toBeNull();
      expect(transactionalEmailFromEnv({ ...env, DATA_BACKEND: "postgres" }), JSON.stringify(env)).toBeNull();
    }
  });

  // ------------------------------------------------ issue #83: the provider switch
  const RESEND_KEY = "re_test_fake_key_not_real_0000";

  it("the switch defaults to smtp when unset or blank, accepts smtp and resend in any case, and names nothing else", () => {
    expect(transactionalEmailProviderOf({})).toBe("smtp");
    expect(transactionalEmailProviderOf({ TRANSACTIONAL_EMAIL_PROVIDER: " " })).toBe("smtp");
    expect(transactionalEmailProviderOf({ TRANSACTIONAL_EMAIL_PROVIDER: "SMTP" })).toBe("smtp");
    expect(transactionalEmailProviderOf({ TRANSACTIONAL_EMAIL_PROVIDER: " Resend " })).toBe("resend");
    expect(transactionalEmailProviderOf({ TRANSACTIONAL_EMAIL_PROVIDER: "sendgrid" })).toBeNull();
  });

  it("RESEND_API_KEY alone selects nothing: with the switch unset or smtp, today's selection holds exactly", async () => {
    for (const choice of [undefined, "", "smtp"]) {
      const base = { RESEND_API_KEY: RESEND_KEY, TRANSACTIONAL_EMAIL_PROVIDER: choice };
      // SMTP complete: the SMTP adapter, and no request ever reaches Resend.
      const calls: string[] = [];
      const realFetch = globalThis.fetch;
      globalThis.fetch = (async (url: string) => {
        calls.push(String(url));
        throw new Error("no network in tests");
      }) as typeof fetch;
      try {
        const smtp = transactionalEmailFromEnv({ ...base, ...SMTP_ENV, DATA_BACKEND: "postgres" });
        expect(smtp?.kind).toBe("transactional");
        // SMTP partial: null, not Resend.
        expect(transactionalEmailFromEnv({ ...base, NORTHLIGHT_SMTP_HOST: "smtp.gmail.com", DATA_BACKEND: "postgres" })).toBeNull();
        // SMTP absent, postgres: null, not Resend.
        expect(transactionalEmailFromEnv({ ...base, DATA_BACKEND: "postgres" })).toBeNull();
        // SMTP absent, files: the outbox fake, which writes a file.
        const fake = transactionalEmailFromEnv({ ...base, NORTHLIGHT_OUTBOX_DIR: dir });
        await fake!.send({ to: "owner@example.com", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` } });
      } finally {
        globalThis.fetch = realFetch;
      }
      expect(calls).toEqual([]);
    }
    expect(readdirSync(dir)).toHaveLength(3);
  });

  it("selects the Resend adapter only for TRANSACTIONAL_EMAIL_PROVIDER=resend with a well formed key, in any backend, and it posts to /emails", async () => {
    for (const backend of [undefined, "files", "postgres"]) {
      const email = transactionalEmailFromEnv({ TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: RESEND_KEY, DATA_BACKEND: backend, NORTHLIGHT_OUTBOX_DIR: dir });
      expect(email?.kind, String(backend)).toBe("transactional");
    }
    // Even with a complete SMTP env, resend means Resend: prove it by the request it makes.
    const calls: string[] = [];
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (url: string) => {
      calls.push(String(url));
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      const email = transactionalEmailFromEnv({ ...SMTP_ENV, NORTHLIGHT_SMTP_FROM: "hello@customerready.app", TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: RESEND_KEY, DATA_BACKEND: "postgres" });
      await email!.send({ to: "owner@example.com", replyTo: SUPPORT_INBOX, template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` } });
    } finally {
      globalThis.fetch = realFetch;
    }
    expect(calls).toEqual([RESEND_API_URL]);
    expect(readdirSync(dir)).toHaveLength(0);
    expect(typeof resendTransactionalEmailProvider).toBe("function");
  });

  it("switch resend with the key missing or malformed fails closed: null, never SMTP, never the fake", () => {
    const broken = [
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend" },
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: "" },
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: "not-a-resend-key" },
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: RESEND_KEY, NORTHLIGHT_SMTP_FROM: "not-an-address" },
      // Pinned From and Reply-To: a deployment value that disagrees is refused, not used.
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: RESEND_KEY, NORTHLIGHT_SMTP_FROM: "brendan@thenorth.example" },
      { TRANSACTIONAL_EMAIL_PROVIDER: "resend", RESEND_API_KEY: RESEND_KEY, NORTHLIGHT_REPLY_TO: "help@elsewhere.example" },
    ];
    for (const env of broken) {
      for (const backend of [undefined, "files", "postgres"]) {
        expect(transactionalEmailFromEnv({ ...env, DATA_BACKEND: backend, NORTHLIGHT_OUTBOX_DIR: dir }), JSON.stringify(env)).toBeNull();
        expect(transactionalEmailFromEnv({ ...SMTP_ENV, ...env, DATA_BACKEND: backend }), JSON.stringify(env)).toBeNull();
      }
    }
  });

  it("an unknown switch value is null in every backend, and nothing throws", () => {
    for (const backend of [undefined, "files", "postgres"]) {
      expect(transactionalEmailFromEnv({ ...SMTP_ENV, TRANSACTIONAL_EMAIL_PROVIDER: "sendgrid", RESEND_API_KEY: RESEND_KEY, DATA_BACKEND: backend, NORTHLIGHT_OUTBOX_DIR: dir })).toBeNull();
    }
  });
});
