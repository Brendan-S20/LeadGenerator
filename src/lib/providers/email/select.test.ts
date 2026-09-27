import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { transactionalEmailFromEnv } from "./select";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-email-select-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("transactionalEmailFromEnv", () => {
  it("is null under DATA_BACKEND=postgres: no live adapter exists, and an outbox file is not delivery to a real customer (INV-2)", () => {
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
    await email!.send({ to: "owner@example.com", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` } });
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
});
