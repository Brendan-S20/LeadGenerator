import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listOutbox } from "./outbox";
import { makeOpsFixture, writeOutboxMessage, type OpsFixture } from "./testing";

let fixture: OpsFixture;

beforeEach(async () => {
  fixture = makeOpsFixture();
});

afterEach(() => {
  fixture.cleanup();
});

describe("listOutbox", () => {
  it("is empty, not an error, before anything is sent", async () => {
    expect(listOutbox(fixture.roots)).toEqual([]);
  });

  it("lists template, recipient, timestamp and the TEST marker, newest first", async () => {
    writeOutboxMessage(
      fixture.roots,
      {
        to: "owner@testbed.example",
        template: "magic_link",
        data: { linkUrl: "https://app.example/account/verify?token=abc", expiresAt: new Date("2026-09-22T11:00:00.000Z") },
      },
      "2026-09-22T10:00:00.000Z",
      "aaaaaaaa",
    );
    writeOutboxMessage(
      fixture.roots,
      {
        to: "owner@testbed.example",
        template: "receipt",
        data: {
          tenantSlug: "testbed-roofing",
          tierName: "Growth",
          amountUsd: 299,
          periodStart: new Date("2026-09-22T10:00:01.000Z"),
          gbpDisclosure: "A Google Business Profile is free to create and manage yourself.",
          test: true,
        },
      },
      "2026-09-22T10:00:01.000Z",
      "bbbbbbbb",
    );

    const rows = listOutbox(fixture.roots);
    expect(rows.map((r) => r.template)).toEqual(["receipt", "magic_link"]);
    expect(rows[0]?.to).toBe("owner@testbed.example");
    expect(rows[0]?.sentAt).toBe("2026-09-22T10:00:01.000Z");
    expect(rows.every((r) => r.marker === "TEST")).toBe(true);
  });

  it("makes the body viewable, with the message data intact", async () => {
    writeOutboxMessage(
      fixture.roots,
      {
        to: "owner@testbed.example",
        template: "magic_link",
        data: { linkUrl: "https://app.example/account/verify?token=abc123", expiresAt: new Date("2026-09-22T11:00:00.000Z") },
      },
      "2026-09-22T10:00:00.000Z",
      "cccccccc",
    );

    const [row] = listOutbox(fixture.roots);
    // A magic link is a live sign-in credential (compliance F3, 2026-09-22):
    // the body stays diagnosable but never re-serves the token.
    expect(row?.body).not.toContain("token=abc123");
    expect(row?.body).toContain("https://app.example/account/verify?[redacted");
    expect(row?.body).toContain("\"marker\": \"TEST\"");
    expect(row?.body).toContain("expiresAt");
  });

  it("lists an unreadable file rather than dropping it silently", async () => {
    mkdirSync(fixture.roots.outboxRoot, { recursive: true });
    writeFileSync(join(fixture.roots.outboxRoot, "2026-09-22-broken.json"), "{ not json", "utf8");
    const [row] = listOutbox(fixture.roots);
    expect(row?.error).not.toBeNull();
    expect(row?.file).toBe("2026-09-22-broken.json");
  });
});
