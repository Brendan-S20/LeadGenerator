import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CALL_TRACKING_LIVE } from "@/app/_lib/call-tracking/flag";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { GROWTH_SMS_ALERTS_LIVE } from "@/app/_lib/growth-sms/flag";
import { SMS_TEXT_BACK_LIVE } from "@/app/_lib/sms/flag";
import { runReviewDraftBatch } from "./batch";
import { REVIEW_REPLIES_LIVE } from "./flag";
import { listDraftTenants, type DraftTenantDeps } from "./tenants";
import { ACCOUNT_URL, connected, NOW, SLUG } from "./testing";

/**
 * Issue #69: the review-draft batch's tenant list. Fakes only: subscription,
 * prospect and pack reads are in memory; the Business Profile is the fake
 * adapter. No live Google HTTP, no email, no model, no Twilio.
 */

type Sub = Awaited<ReturnType<DraftTenantDeps["subscription"]>>;
const facts = (name: string) => ({ displayName: name, services: [{ name: "Water heaters" }, { name: "Drain cleaning", description: "Same day" }] });

const SUBS: Record<string, Sub> = {
  [SLUG]: { state: "active", tier: "command", ownerEmail: "owner@woodwardplumbing.test" },
  "late-command": { state: "past_due", tier: "command", ownerEmail: null },
  "foundation-roofing": { state: "active", tier: "foundation", ownerEmail: "f@example.test" },
  "growth-hvac": { state: "active", tier: "growth", ownerEmail: "g@example.test" },
  "canceled-command": { state: "canceled", tier: "command", ownerEmail: "c@example.test" },
  "dental-command": { state: "active", tier: "command", ownerEmail: "d@example.test" },
  "no-facts-command": { state: "active", tier: "command", ownerEmail: "n@example.test" },
} as unknown as Record<string, Sub>;
const PACKS: Record<string, string | null> = { [SLUG]: "trades_replacement", "late-command": "trades_replacement", "dental-command": "medical_dental" };

function deps(): DraftTenantDeps & { prospectReads: string[] } {
  const prospectReads: string[] = [];
  return {
    prospectReads,
    slugs: async () => Object.keys(SUBS).sort(),
    subscription: async (slug) => SUBS[slug]!,
    packOf: async (slug) => PACKS[slug] ?? null,
    // The account address, unlike the claim form's `ownerEmail` above.
    ownerAddress: async (slug) => `account@${slug}.test`,
    prospect: async (slug) => {
      prospectReads.push(slug);
      if (slug === "no-facts-command") return null;
      return { facts: facts(slug === SLUG ? "Woodward Plumbing" : "Late Co"), vertical: (PACKS[slug] ?? undefined) } as never;
    },
    accountUrl: ACCOUNT_URL,
  };
}

describe("listDraftTenants", () => {
  it("an unreadable account address leaves the digest to the drain, never to the claim form's", async () => {
    const out = await listDraftTenants({ ...deps(), ownerAddress: async () => Promise.reject(new Error("down")) });
    expect(out.map((t) => t.args.ownerEmail)).toEqual([null, null]);
  });

  it("the five live switches stay false in code", () => {
    expect([GBP_ENABLED, REVIEW_REPLIES_LIVE, SMS_TEXT_BACK_LIVE, GROWTH_SMS_ALERTS_LIVE, CALL_TRACKING_LIVE]).toEqual([false, false, false, false, false]);
  });

  it("lists Command active and past_due tenants with drafting args from their business facts; Foundation, Growth, canceled, health, no-type and fact-less tenants are not listed", async () => {
    const d = deps();
    const out = await listDraftTenants(d);
    expect(out.map((t) => t.tenantSlug).sort()).toEqual(["late-command", SLUG].sort());
    expect(out.find((t) => t.tenantSlug === SLUG)!.args).toEqual({
      tier: "command",
      pack: "trades_replacement",
      businessName: "Woodward Plumbing",
      services: ["Water heaters", "Drain cleaning"],
      ownerEmail: `account@${SLUG}.test`,
      accountUrl: ACCOUNT_URL,
    });
    expect(d.prospectReads).not.toContain("foundation-roofing");
    expect(d.prospectReads).not.toContain("growth-hvac");
    expect(d.prospectReads).not.toContain("dental-command");
  });

  it("with GBP_ENABLED forced on only in this test, the batch drafts for the Command tenant from the list and skips Foundation; nothing is written to Google", async () => {
    const { gbpStore, replies, gbp } = await connected();
    const tenants = vi.fn(() => listDraftTenants(deps()));
    const writesBefore = gbp.writes.length;
    const out = await runReviewDraftBatch({ enabled: true, draftsEnabled: true, store: () => gbpStore, replies: () => replies, tenants, gbp: () => gbp, now: () => NOW });
    expect(tenants).toHaveBeenCalledTimes(1);
    expect(out.status).toBe("ran");
    if (out.status !== "ran") return;
    expect(out.connections).toBe(1);
    expect(out.drafted).toBeGreaterThan(0);
    expect((await replies.list(SLUG)).every((r) => r.source === "template" && r.publishedAt === null)).toBe(true);
    expect(await replies.list("foundation-roofing")).toEqual([]);
    expect(gbp.writes.length).toBe(writesBefore);
  });

  it("the tenant list source calls no Google, poster, sender, model or SMS path", () => {
    const text = readFileSync(join(process.cwd(), "src/app/_lib/review-replies/tenants.ts"), "utf8");
    const code = text.split("\n").filter((l) => !/^\s*(\*|\/\/|\/\*\*)/.test(l)).join("\n");
    expect(code).not.toMatch(/liveManagerAdapters|postApprovedReplies|publishApprovedReply|livePoster|sendReplyDigest|twilio|sendSms|anthropic|openai|enabled\s*:/i);
  });
});
