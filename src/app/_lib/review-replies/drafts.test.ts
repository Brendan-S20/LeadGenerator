import { describe, expect, it, vi } from "vitest";
import type { ModelProvider, TransactionalEmail } from "@/lib/providers/types";
import { fakeTransactionalEmailProvider } from "@/lib/providers/email";
import { modelDrafter } from "@/lib/reviews/drafter";
import { draftNewReplies } from "./drafts";
import { ACCOUNT_URL, connected, NOW, SLUG } from "./testing";

/**
 * Issue #69: a new review produces a draft within one drafting run, checked
 * by the rules before it is stored; Command only; nothing reaches Google; the
 * digest goes only through the transactional adapter, mocked here.
 */

const ENV = { NORTHLIGHT_REPLY_TO: "support@customerready.test" };
const ARGS = { tier: "command" as const, pack: "trades_replacement" as const, businessName: "Woodward Plumbing", services: ["Water heaters"], ownerEmail: "owner@woodwardplumbing.test", accountUrl: ACCOUNT_URL };

function mockEmail(): TransactionalEmail & { send: ReturnType<typeof vi.fn> } {
  return { kind: "transactional", send: vi.fn(async () => {}) } as TransactionalEmail & { send: ReturnType<typeof vi.fn> };
}

describe("draftNewReplies", () => {
  it("is refused with the flag off before any review is read", async () => {
    const { gbpStore, replies, connection } = await connected();
    const reviews = vi.spyOn(gbpStore, "reviews");
    const email = mockEmail();
    expect(await draftNewReplies({ ...ARGS, connection }, { gbpStore, replies, email })).toEqual({ status: "refused", reason: "disabled" });
    expect(reviews).not.toHaveBeenCalled();
    expect(email.send).not.toHaveBeenCalled();
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it.each(["growth", "foundation", null] as const)("gives a %s tenant no draft", async (tier) => {
    const { gbpStore, replies, connection } = await connected();
    expect(await draftNewReplies({ ...ARGS, tier, connection }, { enabled: true, gbpStore, replies })).toEqual({ status: "refused", reason: "tier" });
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("gives a health practice no draft (INV-12, compliance C3)", async () => {
    const { gbpStore, replies, connection } = await connected();
    expect(await draftNewReplies({ ...ARGS, pack: "medical_dental", connection }, { enabled: true, gbpStore, replies })).toEqual({ status: "refused", reason: "health" });
    expect(await replies.list(SLUG)).toEqual([]);
  });

  it("needs the owner's reviews grant and a live connection", async () => {
    const off = await connected({ grantReviews: false });
    expect(await draftNewReplies({ ...ARGS, connection: off.connection }, { enabled: true, gbpStore: off.gbpStore, replies: off.replies })).toEqual({
      status: "refused",
      reason: "no_consent",
    });
    const on = await connected();
    await on.gbpStore.revokeConnection(on.connection.id, NOW);
    const [revoked] = await on.gbpStore.connections(SLUG);
    expect(await draftNewReplies({ ...ARGS, connection: revoked! }, { enabled: true, gbpStore: on.gbpStore, replies: on.replies })).toEqual({
      status: "refused",
      reason: "revoked",
    });
  });

  it("drafts each new review once, skips one Google already shows a reply to, and stores no reviewer name", async () => {
    const { gbpStore, replies, connection } = await connected();
    const first = await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, now: () => NOW });
    expect(first).toMatchObject({ status: "drafted", created: [`${SLUG}-r1`, `${SLUG}-r2`] });
    const rows = await replies.list(SLUG);
    expect(rows.map((r) => [r.reviewId, r.status, r.source])).toEqual([
      [`${SLUG}-r1`, "drafted", "template"],
      [`${SLUG}-r2`, "drafted", "template"],
    ]);
    for (const row of rows) {
      expect(row).not.toHaveProperty("reviewerDisplayName");
      expect(JSON.stringify(row)).not.toContain("Kowalski");
      expect(JSON.stringify(row)).not.toContain("A Google user");
      expect(row.approvedBy).toBeNull();
    }
    expect(rows[0]!.text).toContain("Dana");
    expect(rows[1]!.text).toMatch(/^Thank you for your review\. /);

    const again = await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies });
    expect(again).toMatchObject({ status: "drafted", created: [] });
  });

  it("the same words for a 1-star and a 5-star review (no sentiment routing, INV-4)", async () => {
    const { gbpStore, replies, connection } = await connected();
    await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies });
    const [five, one] = await replies.list(SLUG);
    expect(five!.text.replace("Thank you for your review, Dana.", "Thank you for your review.")).toBe(one!.text);
  });

  it("keeps a model draft that passes the rules, and replaces one that breaks them", async () => {
    const { gbpStore, replies, connection } = await connected();
    let call = 0;
    const models = {
      structured: vi.fn(async ({ parse }: { parse: (raw: unknown) => unknown }) => {
        call += 1;
        const reply = call === 1 ? "Thank you, Dana. We're glad the water heater works." : "We're sorry. We'll refund the visit.";
        return { value: parse({ reply }), costUsd: 0, ms: 1 };
      }),
    } as unknown as ModelProvider;
    await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, drafter: modelDrafter(models) });
    const [r1, r2] = await replies.list(SLUG);
    expect([r1!.source, r1!.text]).toEqual(["model", "Thank you, Dana. We're glad the water heater works."]);
    expect(r2!.source).toBe("template");
    expect(r2!.text).not.toMatch(/refund/i);
  });

  it("sends one digest with the count and the account link, and no review text or name", async () => {
    const { gbpStore, replies, connection } = await connected();
    const email = mockEmail();
    const run = await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, email, env: ENV });
    expect(run).toMatchObject({ digest: { sent: true } });
    expect(email.send).toHaveBeenCalledTimes(1);
    const message = email.send.mock.calls[0]![0] as { to: string; template: string; data: { count: number; text: string; accountUrl: string } };
    expect(message.to).toBe("owner@woodwardplumbing.test");
    expect((message as unknown as { replyTo: string }).replyTo).toBe("support@customerready.test");
    expect(message.template).toBe("review_reply_drafts");
    expect(message.data.count).toBe(2);
    expect(message.data.text).toContain(ACCOUNT_URL);
    for (const content of ["Dana", "Kowalski", "water heater", "Late by an hour"]) expect(JSON.stringify(message)).not.toContain(content);

    await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, email, env: ENV });
    expect(email.send).toHaveBeenCalledTimes(1);
  });

  it("the real transactional adapter refuses the digest while it is unapproved", async () => {
    const { gbpStore, replies, connection } = await connected();
    const logger = vi.fn();
    const email = fakeTransactionalEmailProvider({ logger, env: ENV, outbox: { dir: "/nonexistent-outbox-never-written" } });
    const run = await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, email, env: ENV });
    expect(run).toMatchObject({ status: "drafted", digest: { sent: false, reason: "failed" } });
    expect(logger).toHaveBeenCalledWith(expect.objectContaining({ template: "review_reply_drafts", outcome: "failed", errorKind: "notice_unapproved" }));
  });
});

describe("draftNewReplies: a digest that did not go is queued, never dropped (issue #69)", () => {
  it("queues the count when the provider refuses, and queues nothing when there are no new drafts", async () => {
    const { gbpStore, replies, connection } = await connected();
    const queued: [string, number][] = [];
    const queueDigest = async (slug: string, count: number) => void queued.push([slug, count]);
    // The fake provider refuses review_reply_drafts with notice_unapproved while the gate is false.
    const email = fakeTransactionalEmailProvider({ env: ENV });
    const first = await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, email, env: ENV, now: () => NOW, queueDigest });
    expect(first).toMatchObject({ status: "drafted", digest: { sent: false, reason: "failed" } });
    expect(queued).toEqual([[SLUG, 2]]);
    await draftNewReplies({ ...ARGS, connection }, { enabled: true, gbpStore, replies, email, env: ENV, now: () => NOW, queueDigest });
    expect(queued).toHaveLength(1);
  });

  it("with the flag off it drafts nothing and queues nothing", async () => {
    const { gbpStore, replies, connection } = await connected();
    const queueDigest = vi.fn(async () => {});
    await draftNewReplies({ ...ARGS, connection }, { gbpStore, replies, queueDigest });
    expect(queueDigest).not.toHaveBeenCalled();
  });
});
