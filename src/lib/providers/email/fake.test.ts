import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeTransactionalEmailProvider } from "./fake";
import { isEmailError } from "./errors";
import type { EmailMessage } from "./templates";
import type { OutboxRecord } from "./outbox";
import type { EmailLogRecord } from "./log";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-outbox-fake-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("fakeTransactionalEmailProvider", () => {
  it("writes a receipt to the outbox and logs the domain, never the full address", async () => {
    const logs: EmailLogRecord[] = [];
    const email = fakeTransactionalEmailProvider({ logger: (r) => logs.push(r), outbox: { dir } });

    const message: EmailMessage = {
      to: "owner@woodwardplumbing.example",
      template: "receipt",
      data: {
        tenantSlug: "woodward-plumbing",
        tierName: "Growth",
        amountUsd: 299,
        periodStart: new Date("2026-09-01T00:00:00.000Z"),
        gbpDisclosure: "Your Google Business Profile is free to create and manage yourself.",
        test: true,
      },
    };

    await email.send(message);

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")) as OutboxRecord;
    expect(record.to).toBe("owner@woodwardplumbing.example");
    expect(record.marker).toBe("TEST");

    expect(logs).toHaveLength(1);
    expect(logs[0]?.outcome).toBe("sent");
    expect(logs[0]?.toDomain).toBe("woodwardplumbing.example");
    expect(JSON.stringify(logs[0])).not.toContain("owner@woodwardplumbing.example");
  });

  it("rejects a recipient with no @ before ever touching the outbox", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir } });
    const bad: EmailMessage = {
      to: "not-an-address",
      template: "magic_link",
      data: { linkUrl: "https://app.example/auth/x", expiresAt: new Date() },
    };
    await expect(email.send(bad)).rejects.toSatisfy((err: unknown) => isEmailError(err) && err.kind === "invalid_request");
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("rejects a message whose template survived only a runtime cast, not the compiler", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir } });
    const smuggled = { to: "owner@example.com", template: "cold_outreach", data: {} } as unknown as EmailMessage;
    await expect(email.send(smuggled)).rejects.toSatisfy(
      (err: unknown) => isEmailError(err) && err.kind === "unknown_template",
    );
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("delivers magic_link data intact, so a test-mode sign-in can read the link back off disk", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir } });
    const message: EmailMessage = {
      to: "owner@example.com",
      template: "magic_link",
      data: { linkUrl: "https://app.example/auth/signin?token=abc123", expiresAt: new Date("2026-09-21T19:00:00.000Z") },
    };
    await email.send(message);
    const files = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")) as OutboxRecord;
    expect((record.data as { linkUrl: string }).linkUrl).toBe("https://app.example/auth/signin?token=abc123");
  });
});
