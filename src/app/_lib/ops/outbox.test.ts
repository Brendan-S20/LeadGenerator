import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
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
        replyTo: "support@customerready.example", template: "magic_link",
        data: { businessName: "Alpha", linkUrl: "https://app.example/account/verify?token=abc", expiresAt: new Date("2026-09-22T11:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/account/verify?token=abc"}` },
      },
      "2026-09-22T10:00:00.000Z",
      "aaaaaaaa",
    );
    writeOutboxMessage(
      fixture.roots,
      {
        to: "owner@testbed.example",
        replyTo: "support@customerready.example", template: "receipt",
        data: {
          tenantSlug: "testbed-roofing",
          tierName: "Growth",
          amountUsd: tierById("growth").priceUsd,
          paidAt: new Date("2026-09-22T10:00:01.000Z"),
          nextChargeAt: null,
          subject: "Your CustomerReady receipt",
          text: "Thanks. Here's your receipt.",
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
        replyTo: "support@customerready.example", template: "magic_link",
        data: { businessName: "Alpha", linkUrl: "https://app.example/account/verify?token=abc123", expiresAt: new Date("2026-09-22T11:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${"https://app.example/account/verify?token=abc123"}` },
      },
      "2026-09-22T10:00:00.000Z",
      "cccccccc",
    );

    const [row] = listOutbox(fixture.roots);
    // A magic link is a live sign-in credential (compliance F3, 2026-09-22):
    // the body stays diagnosable but never re-serves the token.
    expect(row?.body).not.toContain("token=abc123");
    expect(row?.body).toContain("https://app.example/account/[redacted: live credential, see the store file on disk]");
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

  it("redacts every live link in every string field: a photo link's /u/ token and a magic link's query, in the URL fields and inside text bodies (ruling B2)", async () => {
    const photoLink = "https://app.example/u/fkfaqNaQd5pTJtS50H8lQQ";
    const magic = "https://app.example/account/verify?token=abc123secret";
    writeOutboxMessage(
      fixture.roots,
      {
        to: "owner@testbed.example",
        replyTo: "photos@northlight.test",
        template: "photo_link",
        data: {
          businessName: "Testbed Roofing",
          linkUrl: photoLink,
          subject: "Photos for your site",
          text: `Hi, here's the link to send photos for Testbed Roofing's site from your phone:\n\n${photoLink}\n\nBrendan`,
        },
      } as never,
      "2026-09-25T10:00:00.000Z",
      "cccccccc",
    );
    writeOutboxMessage(
      fixture.roots,
      { to: "owner@testbed.example", replyTo: "support@customerready.example", template: "magic_link", data: { businessName: "Alpha", linkUrl: magic, expiresAt: new Date("2026-09-25T11:00:00.000Z"), subject: "Your CustomerReady sign-in link", text: `Sign in:\n\n${magic}` } },
      "2026-09-25T10:00:01.000Z",
      "dddddddd",
    );
    const rows = listOutbox(fixture.roots);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.error).toBeNull();
      expect(row.body).not.toContain("fkfaqNaQd5pTJtS50H8lQQ");
      expect(row.body).not.toContain("abc123secret");
      expect(row.body).not.toMatch(/https?:\/\/[^\s"]*\?/);
      expect(row.body).not.toMatch(/https?:\/\/[^\s"]*\/u\/[A-Za-z0-9_-]/);
    }
    const photo = rows.find((r) => r.template === "photo_link")!;
    expect(photo.body.split("https://app.example/u/[redacted: live credential, see the store file on disk]").length).toBe(3);
    expect(rows.find((r) => r.template === "magic_link")!.body).toContain("https://app.example/account/[redacted: live credential, see the store file on disk]");
  });

  it("leaves a URL with no query and no /u/ path as written, and keeps sentence punctuation", async () => {
    const { redactLiveLinks } = await import("./outbox");
    expect(redactLiveLinks("See https://walk-roofing.customerready.app/about.")).toBe("See https://walk-roofing.customerready.app/about.");
    expect(redactLiveLinks("Your site: https://walk-roofing.customerready.app/?k=v1.abc.def.")).toBe(
      "Your site: https://walk-roofing.customerready.app/[redacted: live credential, see the store file on disk].",
    );
  });
});
