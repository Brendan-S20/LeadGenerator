/**
 * What `stock_photo_removed` puts on the wire once compliance opens the gate.
 * The gate is false in the tree (`stock-removed.test.ts` holds it there); this
 * file mocks it true so the delivered shape is proven now, not discovered at
 * the first real send: the transactional sender's From, Reply-To exactly
 * `NORTHLIGHT_REPLY_TO`, the pinned words verbatim, and an outbox record
 * holding exactly the approved fields.
 */

import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { withCompanyFooterText } from "@/lib/email-chrome";

vi.mock("./stock-removed", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./stock-removed")>()),
  STOCK_REMOVED_NOTICE_APPROVED: true,
}));

const { fakeTransactionalEmailProvider } = await import("./fake");
const { silentEmailLogger } = await import("./log");
const { smtpTransactionalEmailProvider } = await import("./smtp");
const { buildStockPhotoRemovedEmail, STOCK_REMOVED_NOTICE_APPROVED } = await import("./stock-removed");

const REPLY_TO = "help@customerready.example";
const ENV = { NORTHLIGHT_REPLY_TO: REPLY_TO };
const NOW = new Date("2026-09-28T16:00:00.000Z");

const message = () =>
  buildStockPhotoRemovedEmail(
    {
      tenantSlug: "vandenberg-roofing",
      to: "owner@vandenberg.example",
      businessName: "Vandenberg Roofing",
      siteUrl: "https://vandenberg-roofing.customerready.app/?k=v1.abc",
      plan: false,
      photos: [{ stockPhotoId: "3f2b6a0e-9c1d-4e7a-8b5f-0a1b2c3d4e5f", positionId: "md-home-faq", reason: "rights_request", withdrawnAt: "2026-09-28T13:30:00.000Z" }],
    },
    { env: ENV, now: NOW },
  );

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "customerready-stock-removed-approved-"));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("once approved (gate mocked open)", () => {
  it("the mock took: the send path reads the gate from ./stock-removed", () => {
    expect(STOCK_REMOVED_NOTICE_APPROVED).toBe(true);
  });

  it("over SMTP: the transactional From, Reply-To NORTHLIGHT_REPLY_TO, the pinned words verbatim", async () => {
    const mails: unknown[] = [];
    const provider = smtpTransactionalEmailProvider({
      config: { host: "smtp.example", port: 465, secure: true, user: "u@customerready.example", pass: "app-password", from: "hello@customerready.example" },
      logger: silentEmailLogger,
      transport: {
        async sendMail(mail) {
          mails.push(mail);
          return {};
        },
      },
      sleep: async () => undefined,
      env: ENV,
    });
    const m = message();
    await provider.send(m);
    expect(mails).toEqual([{ from: { name: "Team from CustomerReady", address: "hello@customerready.example" }, to: "owner@vandenberg.example", subject: m.data.subject, text: withCompanyFooterText(m.data.text), html: expect.stringContaining("<!doctype html>"), replyTo: REPLY_TO }]);
  });

  it("through the fake: the outbox record holds the reply-to and exactly the approved fields", async () => {
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir }, env: ENV });
    await email.send(message());
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    const record = JSON.parse(readFileSync(join(dir, files[0]!), "utf8")) as { replyTo: string; template: string; data: Record<string, unknown> };
    expect(record.replyTo).toBe(REPLY_TO);
    expect(record.template).toBe("stock_photo_removed");
    expect(Object.keys(record.data).sort()).toEqual([
      "businessName",
      "plan",
      "positionId",
      "reason",
      "siteUrl",
      "stockPhotoId",
      "subject",
      "tenantSlug",
      "text",
      "withdrawnAt",
    ]);
    expect(record.data.withdrawnAt).toBe("2026-09-28T13:30:00.000Z");
  });

  it("a send with NORTHLIGHT_REPLY_TO changed since the build is refused, even open", async () => {
    const email = fakeTransactionalEmailProvider({ logger: silentEmailLogger, outbox: { dir }, env: { NORTHLIGHT_REPLY_TO: "other@customerready.example" } });
    await expect(email.send(message())).rejects.toMatchObject({ kind: "invalid_request" });
    expect(readdirSync(dir)).toEqual([]);
  });
});
