import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { tierById } from "@/lib/providers/billing";
import { EXPORT_SITE_NO_DOMAIN } from "@/lib/render/html";
import { emptySubscription, type SubscriptionRecord } from "@/app/_lib/billing/store";
import { useStoreBackend } from "@/app/_lib/testing/store-backend";
import { CONTACT_INBOX } from "@/app/control/_components/launch-flags";
import { buildCanceledMessage, buildReceiptMessage } from "./customer-notices";
import { composeReceiptEmail, composeSubscriptionCanceledEmail } from "./notices";

useStoreBackend();

const NOW = new Date("2026-09-27T16:00:00.000Z");
const SITE = "https://vandenberg-roofing.customerready.app/?k=abc123";
const siteLink = async () => SITE;

function active(): SubscriptionRecord {
  return {
    ...emptySubscription("vandenberg-roofing"),
    state: "active",
    ownerEmail: "owner@example.com",
    tier: "growth",
    startedAt: "2026-09-27T15:00:00.000Z",
    currentPeriodEnd: "2026-10-27T15:00:00.000Z",
    activeSessionId: "cs_test_fake_1",
    receipts: [{ key: "k1", type: "checkout.completed", at: "2026-09-27T15:00:00.000Z", tier: "growth", priceUsd: tierById("growth").priceUsd, test: true }],
  };
}

function canceled(): SubscriptionRecord {
  return { ...active(), state: "canceled", canceledAt: "2026-09-27T15:30:00.000Z" };
}

describe("buildReceiptMessage", () => {
  it("carries the approved receipt wording for the latest charge, to the owner, test-marked, replying to the support inbox (issue #83)", async () => {
    const built = await buildReceiptMessage(active(), { origin: "http://localhost:3000", siteLink, now: NOW, env: {} });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    const { message } = built;
    expect(message.to).toBe("owner@example.com");
    expect(message.replyTo).toBe(CONTACT_INBOX);
    // Pinned: the support inbox whatever NORTHLIGHT_REPLY_TO says.
    const watched = await buildReceiptMessage(active(), { origin: "http://localhost:3000", siteLink, now: NOW, env: { NORTHLIGHT_REPLY_TO: "help@customerready.example" } });
    expect(watched.ok && watched.message.replyTo).toBe(CONTACT_INBOX);
    expect(message.data.test).toBe(true);
    expect(message.data.amountUsd).toBe(tierById("growth").priceUsd);
    const expected = composeReceiptEmail({
      tier: { id: "growth", name: message.data.tierName, priceUsd: tierById("growth").priceUsd } as never,
      payment: { mode: "test", paidAt: new Date("2026-09-27T15:00:00.000Z") },
      nextChargeAt: new Date("2026-10-27T15:00:00.000Z"),
      accountUrl: "http://localhost:3000/account",
      siteUrl: SITE,
      domain: { kind: "none" },
      now: NOW,
    });
    expect(message.data.subject).toBe(expected.subject);
    expect(message.data.text).toContain("Billed Sunday, September 27 in test mode. No real card was charged.");
    expect(message.data.text).toContain("We do not offer domain registration yet.");
    expect(message.data.text).toContain(`Your site:\n\n${SITE}`);
  });

  it("refuses by name and builds nothing when a fact is missing", async () => {
    expect(await buildReceiptMessage({ ...active(), ownerEmail: null }, { origin: "http://x", siteLink })).toEqual({ ok: false, reason: "no_recipient" });
    expect(await buildReceiptMessage({ ...active(), receipts: [] }, { origin: "http://x", siteLink })).toEqual({ ok: false, reason: "no_receipt" });
    const noSecret = async () => {
      throw new Error("PREVIEW_SHARE_SECRET missing");
    };
    expect(await buildReceiptMessage(active(), { origin: "http://x", siteLink: noSecret })).toEqual({ ok: false, reason: "no_site_link" });
    expect(await buildReceiptMessage(active(), { origin: "not a url", siteLink })).toEqual({ ok: false, reason: "compose_failed" });
  });
});

describe("buildCanceledMessage", () => {
  const env = { NORTHLIGHT_REPLY_TO: "Help@CustomerReady.example" };
  const args = { to: "owner@example.com", businessName: "Vandenberg Roofing", tier: "growth" as const, test: true, env, now: NOW };

  it("carries the approved wording, names the watched reply-to, and says no domain word", async () => {
    const built = await buildCanceledMessage(canceled(), args);
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.message.replyTo).toBe("help@customerready.example");
    expect(built.message.template).toBe("subscription_canceled");
    const expected = composeSubscriptionCanceledEmail({
      businessName: "Vandenberg Roofing",
      tierName: built.message.data.tierName,
      canceledAt: new Date("2026-09-27T15:30:00.000Z"),
      ends: { timing: "immediately" },
      // A canceled plan's site is offline (issue #803): the cancel unpublishes it and the serving rule needs an active plan.
      site: { kind: "offline" },
      profileManagerAccess: false,
      domain: { kind: "none" },
      test: true,
      now: NOW,
    });
    expect(built.message.data.subject).toBe(expected.subject);
    expect(built.message.data.text).toBe(expected.text);
    expect(built.message.data.text).toContain("Your site is offline now.");
    expect(built.message.data.text).not.toContain("still up");
    expect(built.message.data.text).toContain(EXPORT_SITE_NO_DOMAIN);
    expect(built.message.data.text).not.toMatch(/\bdomain\b/);
  });

  it("without NORTHLIGHT_REPLY_TO nothing is built; nor for a plan that is not canceled", async () => {
    expect(await buildCanceledMessage(canceled(), { ...args, env: {} })).toEqual({ ok: false, reason: "no_reply_to" });
    expect(await buildCanceledMessage(canceled(), { ...args, env: { NORTHLIGHT_REPLY_TO: "a@b.example, c@d.example" } })).toEqual({
      ok: false,
      reason: "no_reply_to",
    });
    expect(await buildCanceledMessage(active(), args)).toEqual({ ok: false, reason: "not_canceled" });
  });
});

describe("subscription_canceled is sent only from the customer's own cancel", () => {
  it("no source file outside the email provider builds the message except the customer notices module", () => {
    const root = process.cwd();
    // The message shape, `template: "subscription_canceled"`. The billing
    // provider's refusal code of the same spelling is not a send.
    // `notices.ts` names it on the pinned copy record, not on a message.
    const allowed = new Set(["src/app/_lib/accounts/customer-notices.ts", "src/app/_lib/accounts/notices.ts"]);
    const hits: string[] = [];
    for (const file of sourceFiles(join(root, "src"))) {
      const rel = relative(root, file);
      if (rel.startsWith("src/lib/providers/email/") || /\.test\.tsx?$/.test(rel)) continue;
      if (/template:\s*["'`]subscription_canceled["'`]/.test(readFileSync(file, "utf8"))) hits.push(rel);
    }
    expect(hits.filter((h) => !allowed.has(h))).toEqual([]);
    // And the builder's one caller is the customer's cancel action.
    const callers = [...sourceFiles(join(root, "src"))]
      .map((f) => relative(root, f))
      .filter((rel) => !/\.test\.tsx?$/.test(rel) && rel !== "src/app/_lib/accounts/customer-notices.ts")
      .filter((rel) => readFileSync(join(root, rel), "utf8").includes("buildCanceledMessage"));
    expect(callers).toEqual(["src/app/control/account/actions.ts"]);
    const webhook = readFileSync(join(root, "src/app/_lib/billing/webhook.ts"), "utf8");
    expect(webhook).not.toContain("subscription_canceled\"");
    expect(webhook).not.toContain("buildCanceledMessage");
  });
});

function sourceFiles(root: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(root)) {
    const path = join(root, name);
    if (statSync(path).isDirectory()) out.push(...sourceFiles(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path);
  }
  return out;
}
