import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { writeOutbox, type OutboxRecord } from "./outbox";
import type { EmailMessage } from "./templates";

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-outbox-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("writeOutbox", () => {
  it("writes one JSON file per message, marked TEST, with the recipient, template and data intact", () => {
    const message: EmailMessage = {
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/abc123", expiresAt: new Date("2026-09-21T18:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/abc123"}` },
    };

    const path = writeOutbox(message, { dir, now: () => new Date("2026-09-21T18:04:00.000Z"), idFactory: () => "fixed" });

    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(path).toContain(dir);

    const record = JSON.parse(readFileSync(path, "utf8")) as OutboxRecord;
    expect(record.to).toBe("owner@example.com");
    expect(record.replyTo).toBe("support@customerready.example");
    expect(record.template).toBe("magic_link");
    expect(record.marker).toBe("TEST");
    expect(record.sentAt).toBe("2026-09-21T18:04:00.000Z");
    const data = record.data as unknown as { linkUrl: string; expiresAt: string };
    expect(data.linkUrl).toBe("https://app.example/auth/abc123");
    // Date fields survive JSON.stringify as ISO strings, which is what a
    // magic-link reader parsing this file back off disk gets.
    expect(data.expiresAt).toBe("2026-09-21T18:00:00.000Z");
  });

  it("creates the directory if it does not exist yet", () => {
    const nested = join(dir, "does", "not", "exist", "yet");
    const message: EmailMessage = {
      to: "owner@example.com",
      replyTo: "help@customerready.example",
      template: "subscription_canceled",
      data: {
        businessName: "Alpha",
        tenantSlug: "x",
        tierName: "Growth",
        canceledAt: new Date(),
        timing: "immediately",
        endsAt: new Date(),
        subject: "Your CustomerReady plan is canceled",
        text: "Hi,",
        test: true,
      },
    };
    const path = writeOutbox(message, { dir: nested });
    expect(readdirSync(nested)).toHaveLength(1);
    expect(path).toContain(nested);
  });

  it("writes a separate file per message rather than overwriting", () => {
    const receipt: EmailMessage = {
      to: "owner@example.com",
      replyTo: "support@customerready.example", template: "receipt",
      data: {
        tenantSlug: "x",
        tierName: "Growth",
        amountUsd: tierById("growth").priceUsd,
        paidAt: new Date(),
        nextChargeAt: null,
        subject: "Your CustomerReady receipt",
        text: "Thanks. Here's your receipt.",
        test: true,
      },
    };
    writeOutbox(receipt, { dir, idFactory: () => "a" });
    writeOutbox(receipt, { dir, idFactory: () => "b" });
    expect(readdirSync(dir)).toHaveLength(2);
  });
});
