import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeGbpProvider } from "@/lib/providers/gbp";
import { REF as GBP_REF, LOCATION } from "@/app/_lib/gbp/testing";

/**
 * #159 after #160: a post is made as CustomerReady's own manager account
 * (the manager model, INV-5), never with an owner token. The production
 * poster is `liveManagerAdapters().gbp`, built only with both flags on.
 * Google is the fake adapter; the live adapter is replaced here, never called.
 */

const live = vi.hoisted(() => ({ adapters: null as null | (() => unknown) }));
vi.mock("@/app/_lib/gbp/wiring", async (orig) => {
  const real = await orig<typeof import("@/app/_lib/gbp/wiring")>();
  return { ...real, liveManagerAdapters: (...args: unknown[]) => (live.adapters ? live.adapters() : real.liveManagerAdapters(...(args as []))) };
});

// The posted notice is unapproved in code; these tests stand in the gate (`owner-notices/gate.ts`).
const notice = vi.hoisted(() => ({ approved: true, ready: true }));
vi.mock("@/app/_lib/owner-notices/gate", () => ({ noticeApproved: () => notice.approved, noticeReady: async () => notice.approved && notice.ready }));

const { approveReply } = await import("./owner");
const { draftNewReplies } = await import("./drafts");
const { livePoster } = await import("./wiring");
const { ACCOUNT_URL, COMMAND, connected, MANAGER_ACCOUNT, NOW, OWNER, SLUG } = await import("./testing");

const ON = { enabled: true, now: () => NOW, packOf: async () => "trades_replacement" } as const;

async function drafted() {
  const env = await connected();
  await draftNewReplies(
    { connection: env.connection, tier: "command", pack: "trades_replacement", businessName: "Woodward Plumbing", services: [], ownerEmail: null, accountUrl: ACCOUNT_URL },
    { enabled: true, gbpStore: env.gbpStore, replies: env.replies, now: () => NOW },
  );
  return env;
}

afterEach(() => {
  notice.approved = true;
  notice.ready = true;
  live.adapters = null;
});

describe("posting as CustomerReady's manager account", () => {
  it("the connection's account is our manager account, and the default poster is the manager adapter", async () => {
    const { gbpStore, replies, connection, gbp } = await drafted();
    expect(connection.ref).toEqual(GBP_REF);
    expect(connection.ref.accountId).toBe(MANAGER_ACCOUNT);
    expect(connection).not.toHaveProperty("refreshTokenEnc");
    const managerGbp = fakeGbpProvider({ locations: [LOCATION] });
    managerGbp.setReviews(connection.ref, await gbp.listReviews(connection.ref));
    live.adapters = () => ({ manager: {}, gbp: managerGbp });

    const text = (await replies.get(SLUG, `${SLUG}-r1`))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: `${SLUG}-r1`, text, userId: OWNER }, { ...ON, publishEnabled: true, gbpStore, replies })).toBe("posted");
    expect(managerGbp.writes).toEqual([expect.objectContaining({ kind: "replyToReview", ref: { accountId: MANAGER_ACCOUNT, locationId: GBP_REF.locationId }, body: text })]);
  });

  it("with the flags off, the manager adapter is never built", async () => {
    const { gbpStore, replies } = await drafted();
    const built = vi.fn(() => ({ manager: {}, gbp: fakeGbpProvider({ locations: [LOCATION] }) }));
    live.adapters = built;
    const text = (await replies.get(SLUG, `${SLUG}-r1`))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: `${SLUG}-r1`, text, userId: OWNER }, { ...ON, gbpStore, replies })).toBe("approved");
    expect(built).not.toHaveBeenCalled();
  });

  it("with the flags forced on but no manager credential configured, the approval stands and nothing posts", async () => {
    const { gbpStore, replies } = await drafted();
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const text = (await replies.get(SLUG, `${SLUG}-r1`))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: `${SLUG}-r1`, text, userId: OWNER }, { ...ON, publishEnabled: true, gbpStore, replies })).toBe("approved");
    expect((await replies.get(SLUG, `${SLUG}-r1`))!.status).toBe("approved");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it.each([
    ["is not approved to send", "approved", "approved"],
    ["cannot be queued (no outbox)", "ready", "post_failed"],
  ] as const)("INV-2: when the posted notice %s, Google is neither read nor written and the approval stands", async (_why, off, outcome) => {
    const { gbpStore, replies } = await drafted();
    const managerGbp = fakeGbpProvider({ locations: [LOCATION] });
    const read = vi.spyOn(managerGbp, "getReview");
    live.adapters = () => ({ manager: {}, gbp: managerGbp });
    notice[off] = false;
    const text = (await replies.get(SLUG, `${SLUG}-r1`))!.text;
    expect(await approveReply(SLUG, COMMAND, { reviewId: `${SLUG}-r1`, text, userId: OWNER }, { ...ON, publishEnabled: true, gbpStore, replies })).toBe(outcome);
    expect((await replies.get(SLUG, `${SLUG}-r1`))!.status).toBe("approved");
    expect(read).not.toHaveBeenCalled();
    expect(managerGbp.writes).toHaveLength(0);
  });
});
