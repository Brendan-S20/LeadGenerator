import { describe, expect, it } from "vitest";
import { syncReviewsThenDraft } from "./after-sync";
import { draftNewReplies } from "./drafts";
import { approveReply, ownerReplyView, postApprovedReplies, turnOnReplies } from "./owner";
import { listDraftTenants } from "./tenants";
import { sweepReplyContent } from "./withdraw";
import { ACCOUNT_URL, COMMAND, connected, NOW, OWNER, SLUG } from "./testing";

/** INV-12: a business with no type set may be a health practice, so it gets no replies. */

const R1 = `${SLUG}-r1`;
const NO_TYPE = { enabled: true, publishEnabled: true, allowDraftCopy: true, now: () => NOW, packOf: async () => null };
const ARGS = { tier: "command", pack: null, businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL } as const;

async function drafted() {
  const env = await connected();
  await draftNewReplies({ ...ARGS, pack: "trades_replacement", connection: env.connection }, { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW });
  return env;
}

describe("a business with no type set", () => {
  it("is not told it is a health practice, and keeps the turn-off control", async () => {
    const { gbpStore, replies } = await drafted();
    expect(await ownerReplyView(SLUG, COMMAND, { ...NO_TYPE, gbpStore, replies })).toEqual({ kind: "unavailable", consentOn: true, silent: true });
    const fresh = await connected({ grantReviews: false });
    expect(await ownerReplyView(SLUG, COMMAND, { ...NO_TYPE, gbpStore: fresh.gbpStore, replies: fresh.replies })).toEqual({ kind: "hidden" });
  });

  it("can turn nothing on, approve nothing and post nothing", async () => {
    const { gbpStore, replies, gbp } = await drafted();
    const deps = { ...NO_TYPE, gbpStore, replies, gbp };
    const text = (await replies.get(SLUG, R1))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: R1, text, userId: OWNER }, deps)).toBe("failed");
    expect(await postApprovedReplies(SLUG, COMMAND, deps)).toEqual({ status: "refused" });
    const fresh = await connected({ grantReviews: false });
    expect(await turnOnReplies(SLUG, COMMAND, { userId: OWNER, checked: true }, { ...deps, gbpStore: fresh.gbpStore, replies: fresh.replies })).toBe("failed");
    expect(await fresh.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    expect(gbp.writes).toEqual([]);
  });

  it("gets no draft, in the batch or after a sync", async () => {
    const { gbpStore, replies, connection, gbp } = await connected();
    const drafts = { enabled: true, gbpStore, replies, now: () => NOW };
    expect(await draftNewReplies({ ...ARGS, connection }, drafts)).toEqual({ status: "refused", reason: "health" });
    const after = await syncReviewsThenDraft(connection, ARGS, { sync: { enabled: true, store: gbpStore, gbp, now: () => NOW }, drafts: { enabled: true, replies, now: () => NOW } });
    expect(after.drafts?.status ?? "none").not.toBe("drafted");
    expect(await replies.list(SLUG)).toEqual([]);
    const listed = await listDraftTenants({ slugs: async () => [SLUG], subscription: async () => ({ ...COMMAND, ownerEmail: null }), ownerAddress: async () => null, prospect: async () => ({ facts: { displayName: "Woodward Plumbing", services: [] } as never, vertical: undefined }), packOf: async () => null, accountUrl: ACCOUNT_URL });
    expect(listed).toEqual([]);
  });

  it("keeps the reply grant in the daily sweep, and ops is told the type is missing", async () => {
    const { gbpStore, replies } = await drafted();
    const alerts: Record<string, string>[] = [];
    const out = await sweepReplyContent({ gbpStore, replies, subscription: async () => ({ state: "active", tier: "growth" }), planAllows: async () => true, packOf: async () => null, alert: (l) => alerts.push(l), now: () => NOW });
    expect(out).toMatchObject({ failed: 0 });
    expect(await gbpStore.activeGrant(SLUG, "reviews")).not.toBeNull();
    expect(alerts).toContainEqual({ event: "review_reply.no_type", tenant: SLUG });
  });

  it("is told apart from a confirmed health practice, whose grant the sweep revokes", async () => {
    const { gbpStore, replies } = await drafted();
    const alerts: Record<string, string>[] = [];
    await sweepReplyContent({ gbpStore, replies, subscription: async () => ({ state: "active", tier: "growth" }), planAllows: async () => true, packOf: async () => "medical_dental", alert: (l) => alerts.push(l), now: () => NOW });
    expect(await gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    expect(alerts.map((l) => l.event)).not.toContain("review_reply.no_type");
  });
});
