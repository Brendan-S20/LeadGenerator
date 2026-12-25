import { afterEach, describe, expect, it, vi } from "vitest";
import { disconnectOnCancel } from "@/app/_lib/gbp/cancel";
import { disconnectManager } from "@/app/_lib/gbp/manager";
import { drainOwnerNotices, type DrainDeps } from "@/app/_lib/owner-notices/drain";
import { memoryOutboxStore, NOTICE_WINDOW_MS, type OutboxStore } from "@/app/_lib/owner-notices/outbox";
import { postedKey } from "@/app/_lib/owner-notices/posted-key";
import { fakeTransactionalEmailProvider, REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED } from "@/lib/providers/email";
import { EMAIL_FOOTER } from "../photos/copy";
import { renderUnconfirmedNotice } from "./email";
import { turnOffReplies } from "./owner";
import { R1, recoveryEnv } from "./recovery-testing";
import { NOW, OWNER, SLUG } from "./testing";
import { queueUnconfirmed, UNCONFIRMED_QUEUE_MS } from "./unconfirmed";
import { sweepReplyContent } from "./withdraw";

/**
 * Issue #69: when the "we couldn't confirm your Google reply posted" notice is
 * queued, and when it is not. Google is the fake; no request leaves the process.
 */

type Env = Awaited<ReturnType<typeof recoveryEnv>>;

async function env(opts: Parameters<typeof recoveryEnv>[0] = {}) {
  const e = await recoveryEnv(opts);
  const outbox = memoryOutboxStore();
  return { ...e, outbox, deps: { ...e.deps, outbox } };
}
type E = Awaited<ReturnType<typeof env>>;

/** The send's answer is lost and Google does not show the reply. */
async function unanswered(e: Env) {
  e.gbp.failNext("unavailable");
  expect(await e.approve()).toBe("post_failed");
}

const queued = async (outbox: ReturnType<typeof memoryOutboxStore>) => (await outbox.all()).filter((r) => r.kind === "reply_unconfirmed");
const sentAt = async (e: E) => (await e.replies.attempts.get(SLUG, R1))!.attemptedAt;
const disconnect = (e: E, more: Partial<Parameters<typeof disconnectManager>[1]> = {}) =>
  disconnectManager(SLUG, {
    store: e.gbpStore,
    adapters: () => ({ gbp: e.gbp, manager: { removeManager: async () => {} } }) as never,
    now: () => NOW,
    lastRead: { deps: e.deps },
    byOwner: true,
    outbox: e.outbox,
    ...more,
  });

const owners = [
  ["turn-off", (e: E) => turnOffReplies(SLUG, e.deps)],
  ["disconnect", (e: E) => disconnect(e)],
] as const;

afterEach(() => vi.useRealTimers());

describe.each(owners)("an owner's %s", (_name, run) => {
  it("queues one notice for an unconfirmed send, holding only its time", async () => {
    const e = await env();
    await unanswered(e);
    const first = await sentAt(e);
    await run(e);
    const rows = await queued(e.outbox);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.payload).toEqual({ kind: "reply_unconfirmed", sentAt: first });
    expect(rows[0]!.dedupeKey).toBe(postedKey(R1, new Date(first)));
    expect(rows[0]!.dueBy.getTime()).toBe(rows[0]!.createdAt.getTime() + NOTICE_WINDOW_MS);
  });

  it("queues nothing when the last read confirms the reply", async () => {
    const e = await env();
    await e.lost();
    await run(e);
    expect(await queued(e.outbox)).toEqual([]);
  });

  it("queues nothing when the reply is confirmed but could not be recorded", async () => {
    const e = await env({ failLogAction: () => true });
    await e.lost();
    await run(e);
    expect((await e.replies.attempts.get(SLUG, R1))!.confirmedAt).toBeTruthy();
    expect(await queued(e.outbox)).toEqual([]);
  });

  it("queues nothing when nothing was ever sent", async () => {
    const e = await env();
    await run(e);
    expect(await queued(e.outbox)).toEqual([]);
  });

  it("succeeds when the database refuses the new kind, as before 0092", async () => {
    const e = await env();
    await unanswered(e);
    const refuses: OutboxStore = { ...e.outbox, enqueue: async () => Promise.reject(new Error("check constraint")) };
    const log = vi.spyOn(console, "warn").mockImplementation(() => {});
    const broken = { ...refuses, all: e.outbox.all };
    const result = await run({ ...e, outbox: broken, deps: { ...e.deps, outbox: broken } });
    expect(result).toEqual(_name === "turn-off" ? "consent_off" : expect.objectContaining({ ok: true }));
    expect(await e.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    expect(log.mock.calls.flat().join()).toContain("reply_unconfirmed not queued");
    log.mockRestore();
  });
});

describe("cases that queue nothing", () => {
  it("the end of a plan", async () => {
    const e = await env();
    await unanswered(e);
    const enqueue = vi.spyOn(e.outbox, "enqueue");
    await disconnectOnCancel(SLUG, { store: e.gbpStore, disconnect: (slug, deps) => disconnectManager(slug, { ...deps, outbox: e.outbox, lastRead: { deps: e.deps } }) });
    expect(await e.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    expect(enqueue).not.toHaveBeenCalled();
  });

  it("leaving Command, then an owner disconnect or turn-off", async () => {
    const e = await env();
    await unanswered(e);
    await sweepReplyContent({ gbpStore: e.gbpStore, replies: e.replies, subscription: async () => ({ state: "active", tier: "growth" }), now: () => NOW, planAllows: async () => false, packOf: async () => "trades_replacement" });
    expect(await e.gbpStore.activeGrant(SLUG, "reviews")).toBeNull();
    await turnOffReplies(SLUG, e.deps);
    await disconnect(e);
    expect(await queued(e.outbox)).toEqual([]);
  });

  it("an owner who turns off twice gets one row", async () => {
    const e = await env();
    await unanswered(e);
    await turnOffReplies(SLUG, e.deps);
    await turnOffReplies(SLUG, e.deps);
    await disconnect(e);
    expect(await queued(e.outbox)).toHaveLength(1);
  });
});

describe("queueing never holds the owner's action", () => {
  it("gives up on an outbox that does not answer", async () => {
    const e = await env();
    await unanswered(e);
    vi.useFakeTimers();
    const log = vi.fn();
    const hangs: OutboxStore = { ...e.outbox, enqueue: () => new Promise(() => {}) };
    const done = queueUnconfirmed(SLUG, { replies: e.replies, outbox: hangs, now: NOW, log });
    await vi.advanceTimersByTimeAsync(UNCONFIRMED_QUEUE_MS);
    await done;
    expect(log).toHaveBeenCalledWith(`[notices] reply_unconfirmed not queued for ${SLUG}`);
  });
});

describe("the drain", () => {
  async function held() {
    const e = await env();
    await unanswered(e);
    await turnOffReplies(SLUG, e.deps);
    return e;
  }
  function drainDeps(e: E, more: Partial<DrainDeps> = {}) {
    const sender = fakeTransactionalEmailProvider({ env: { NEXT_PUBLIC_APP_URL: "https://customerready.test" } });
    const send = vi.spyOn(sender, "send").mockResolvedValue(undefined as never);
    const deps: DrainDeps = {
      store: e.outbox,
      sender: () => sender,
      ownerAddress: async () => "owner@example.com",
      businessName: async () => "Woodward Plumbing",
      accountUrl: () => "https://customerready.test/account",
      now: () => NOW,
      log: () => {},
      stillUnconfirmed: async (slug, key) => (await e.replies.attempts.list(slug)).some((a) => !a.confirmedAt && postedKey(a.reviewId, new Date(a.attemptedAt)) === key),
      ...more,
    };
    return { deps, send };
  }
  const later = (ms: number) => () => new Date(NOW.getTime() + ms);
  const on = { gbp_change: true, reply_digest: true, reply_posted: true, reply_unconfirmed: true };

  it("sends nothing while the constant is false", async () => {
    expect(REVIEW_REPLY_UNCONFIRMED_NOTICE_APPROVED).toBe(false);
    const e = await held();
    const { deps, send } = drainDeps(e);
    await drainOwnerNotices(deps);
    expect(send).not.toHaveBeenCalled();
    expect((await queued(e.outbox))[0]!.sentAt).toBeNull();
  });

  it("sends a fresh row once switched on, without stamping the log", async () => {
    const e = await held();
    const stamp = vi.fn(async () => {});
    const { deps, send } = drainDeps(e, { approved: on, stampNotified: stamp });
    await drainOwnerNotices(deps);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0].template).toBe("review_reply_unconfirmed");
  });

  it("never sends a row past its due time", async () => {
    const e = await held();
    const { deps, send } = drainDeps(e, { approved: on, now: later(NOTICE_WINDOW_MS + 60_000) });
    await drainOwnerNotices(deps);
    await drainOwnerNotices(deps);
    expect(send).not.toHaveBeenCalled();
  });

  it("closes a row whose send is no longer unconfirmed", async () => {
    const e = await held();
    await e.replies.attempts.close(SLUG, R1);
    const { deps, send } = drainDeps(e, { approved: on });
    await drainOwnerNotices(deps);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends none when it cannot ask", async () => {
    const e = await held();
    const { deps, send } = drainDeps(e, { approved: on, stillUnconfirmed: undefined });
    await drainOwnerNotices(deps);
    expect(send).not.toHaveBeenCalled();
  });
});

describe("turned back on afterwards", () => {
  it("never writes the old reply to Google by itself", async () => {
    const e = await env();
    await unanswered(e);
    await turnOffReplies(SLUG, e.deps);
    await e.gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: OWNER, grantedAt: new Date(NOW.getTime() + 1000), method: "portal_toggle", evidence: "test" });
    const write = vi.spyOn(e.gbp, "replyToReview");
    e.clock.now = new Date(NOW.getTime() + 25 * 3_600_000);
    await e.retry();
    await e.retry();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("the words", () => {
  it("are the approved ones, with the time of the send and the footer", () => {
    const { subject, text } = renderUnconfirmedNotice({ businessName: "Woodward Plumbing", sentAt: new Date("2026-12-25T21:05:00Z"), timeZone: "America/New_York" });
    expect(subject).toBe("We couldn't confirm your Google reply posted for Woodward Plumbing");
    expect(text).toBe(
      "Hi,\n\n" +
        "You approved a reply to a review on the Google Business Profile for Woodward Plumbing. We sent it to Google on Friday, December 25 at 4:05 PM EST and did not get a clear answer, so your reply may or may not be there.\n\n" +
        "Please look at your reviews on Google. If the reply is there, you don't need to do anything. If it isn't, you can post it yourself on Google.\n\n" +
        "Because you disconnected your profile or turned drafted replies off, we will not check again while they are off. We will not send it again unless you approve it again.\n\n" +
        `${EMAIL_FOOTER}\n`,
    );
  });
});
