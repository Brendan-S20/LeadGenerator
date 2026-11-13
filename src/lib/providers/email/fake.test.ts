import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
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
      replyTo: "support@customerready.example", template: "receipt",
      data: {
        tenantSlug: "woodward-plumbing",
        tierName: "Growth",
        amountUsd: tierById("growth").priceUsd,
        paidAt: new Date("2026-09-01T00:00:00.000Z"),
        nextChargeAt: null,
        subject: "Your CustomerReady receipt",
        text: "Thanks. Here's your receipt.",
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
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/x", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/x"}` },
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
      replyTo: "support@customerready.example", template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/auth/signin?token=abc123", expiresAt: new Date("2026-09-21T19:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/auth/signin?token=abc123"}` },
    };
    await email.send(message);
    const files = readdirSync(dir);
    const record = JSON.parse(readFileSync(join(dir, files[0] as string), "utf8")) as OutboxRecord;
    expect((record.data as { linkUrl: string }).linkUrl).toBe("https://app.example/auth/signin?token=abc123");
  });

  const linkMessage = (overrides: Record<string, unknown> = {}): EmailMessage =>
    ({
      to: "owner@alpha.example",
      replyTo: "photos@northlight.example",
      template: "photo_link",
      data: {
        businessName: "Alpha Roofing",
        linkUrl: "https://app.example/u/tok_0123456789",
        subject: "Photos for your site",
        text: "Hi, here's the link.\n\nhttps://app.example/u/tok_0123456789",
      },
      ...overrides,
    }) as EmailMessage;

  it("records a photo email's reply-to in the outbox file, and logs neither address nor link (U2)", async () => {
    const logs: EmailLogRecord[] = [];
    const email = fakeTransactionalEmailProvider({ logger: (r) => logs.push(r), outbox: { dir } });
    await email.send(linkMessage());
    await email.send({
      to: "owner@alpha.example",
      replyTo: "photos@northlight.example",
      template: "photos_up",
      data: { businessName: "Alpha Roofing", siteUrl: "https://alpha.example/?k=abc", added: 2, removed: 0, subject: "Up", text: "Hi" },
    });
    const records = readdirSync(dir)
      .sort()
      .map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")) as OutboxRecord);
    expect(records.map((r) => [r.template, r.replyTo, r.to])).toEqual(
      expect.arrayContaining([
        ["photo_link", "photos@northlight.example", "owner@alpha.example"],
        ["photos_up", "photos@northlight.example", "owner@alpha.example"],
      ]),
    );
    const link = records.find((r) => r.template === "photo_link")!;
    expect(link.data).toEqual(linkMessage().data);
    expect(logs.map((l) => l.outcome)).toEqual(["sent", "sent"]);
    const logged = JSON.stringify(logs);
    for (const secret of ["owner@", "photos@", "tok_0123456789", "k=abc"]) expect(logged).not.toContain(secret);
  });

  it("records a sign-in link's reply-to (issue #83: every human-facing email names one)", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir } });
    await email.send({ to: "owner@example.com", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` } });
    const [file] = readdirSync(dir);
    expect((JSON.parse(readFileSync(join(dir, file as string), "utf8")) as OutboxRecord).replyTo).toBe("support@customerready.example");
  });

  it("refuses a sign-in link or a receipt with no reply-to (issue #83)", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir } });
    const noReply = {
      to: "owner@example.com",
      template: "magic_link",
      data: { businessName: "Alpha", linkUrl: "https://app.example/a", expiresAt: new Date(), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/a"}` },
    } as unknown as EmailMessage;
    await expect(email.send(noReply)).rejects.toSatisfy((err: unknown) => isEmailError(err) && err.kind === "invalid_request");
    expect(readdirSync(dir)).toHaveLength(0);
  });

  it("refuses, before the outbox, a photo email whose reply-to is missing or not one plain address, or whose words are missing", async () => {
    const logs: EmailLogRecord[] = [];
    const email = fakeTransactionalEmailProvider({ logger: (r) => logs.push(r), outbox: { dir } });
    const cases: EmailMessage[] = [
      linkMessage({ replyTo: undefined }),
      linkMessage({ replyTo: "" }),
      linkMessage({ replyTo: "Photos <photos@northlight.example>" }),
      linkMessage({ replyTo: "photos@northlight.example, x@evil.example" }),
      linkMessage({ replyTo: "photos@northlight.example\r\nBcc: x@evil.example" }),
      linkMessage({ data: { businessName: "A", linkUrl: "https://app.example/u/t", subject: " ", text: "Hi" } }),
      linkMessage({ data: { businessName: "A", linkUrl: "https://app.example/u/t", subject: "S" } }),
    ];
    for (const message of cases) {
      const error = await email.send(message).then(
        () => null,
        (e: unknown) => e,
      );
      expect(isEmailError(error) && error.kind === "invalid_request", JSON.stringify(message)).toBe(true);
      // The refusal never quotes the value it refused.
      expect((error as Error).message).not.toContain("evil");
    }
    expect(readdirSync(dir)).toHaveLength(0);
    expect(logs.every((l) => l.outcome === "failed" && l.errorKind === "invalid_request")).toBe(true);
  });

  it("refuses a reply-to smuggled onto the ops alert, the one template that carries none", async () => {
    const email = fakeTransactionalEmailProvider({ outbox: { dir }, env: { OPS_ALERT_TO: "ops@northlight.example" } });
    const smuggled = {
      to: "ops@northlight.example",
      replyTo: "photos@northlight.example",
      template: "ops_alert",
      data: { kind: "intake_purge_unfinished", checkedAt: new Date(), reason: "failed" },
    } as unknown as EmailMessage;
    await expect(email.send(smuggled)).rejects.toSatisfy((err: unknown) => isEmailError(err) && err.kind === "invalid_request");
    expect(readdirSync(dir)).toHaveLength(0);
  });
});
