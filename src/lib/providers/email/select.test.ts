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
    await email!.send({ to: "owner@example.com", template: "magic_link", data: { linkUrl: "https://app.example/a", expiresAt: new Date() } });
    expect(readdirSync(dir)).toHaveLength(1);
  });
});
