import { describe, expect, it, vi } from "vitest";
import { disconnectManager } from "@/app/_lib/gbp/manager";
import { ATTEMPT_RETENTION_DAYS, expireAttempts } from "./attempt-retention";
import { resolveAttempt } from "./recovery";
import { beginLastRead, LAST_READ_PREPARE_MS, LAST_READ_TOTAL_MS } from "./last-read";
import { editReply, ownerReplyView, skipReply, turnOffReplies } from "./owner";
import { runReviewPostBatch } from "./post-batch";
import { act, LATER, R1, recoveryEnv } from "./recovery-testing";
import { sweepReplyContent } from "./withdraw";
import { COMMAND, NOW, OWNER, SLUG } from "./testing";

/**
 * Issue #69: Sentry's S1 to S3 and the compliance ruling on PR #946. Google is
 * the fake; no request leaves the process.
 */

type Env = Awaited<ReturnType<typeof recoveryEnv>>;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const at = (ms: number) => new Date(NOW.getTime() + ms);

/** A send whose answer is lost and which Google does not show (yet). */
async function unanswered(opts: Parameters<typeof recoveryEnv>[0] = {}): Promise<Env> {
  const e = await recoveryEnv(opts);
  e.gbp.failNext("unavailable");
  expect(await e.approve()).toBe("post_failed");
  return e;
}

const open = (e: Env) => e.replies.attempts.list(SLUG);
const events = (e: Env) => e.alert.mock.calls.map((c) => c[0].event);

describe("S1: one post is logged once", () => {
  it("when two settlers run at once", async () => {
    const e = await recoveryEnv();
    await e.lost();
    e.clock.now = LATER;
    await Promise.all([e.retry(), e.retry(), skipReply(SLUG, COMMAND, act, e.deps)]);
    expect(await e.logged()).toHaveLength(1);
  });

  it("when the run stops after the log write", async () => {
    const e = await recoveryEnv();
    await e.lost();
    e.clock.now = LATER;
    vi.spyOn(e.replies.attempts, "close").mockRejectedValueOnce(new Error("stopped"));
    await e.retry();
    expect(await open(e)).toHaveLength(1);
    await e.retry();
    expect(await e.logged()).toHaveLength(1);
    expect(await open(e)).toEqual([]);
    expect((await e.row()).status).toBe("published");
  });
});

describe("S2: skipping right after a lost answer", () => {
  it("still logs and announces a reply that appears later", async () => {
    const e = await unanswered();
    expect(await skipReply(SLUG, COMMAND, act, e.deps)).toBe("skipped");
    await e.googleShows(e.text, at(60_000));
    e.clock.now = LATER;
    await e.retry();
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledWith(SLUG, R1, NOW);
    expect((await e.row()).status).toBe("rejected");
    expect(await open(e)).toEqual([]);
  });
});

describe("S3 and item 5: words the owner pasted are not ours", () => {
  it("after consent is turned off, a pasted copy gets no read and no notice", async () => {
    const e = await unanswered();
    await turnOffReplies(SLUG, e.deps);
    await e.googleShows(e.text, at(5 * HOUR));
    const read = vi.spyOn(e.gbp, "getReview");
    e.clock.now = at(6 * HOUR);
    await e.retry();
    expect(read).not.toHaveBeenCalled();
    expect(e.notifyPosted).not.toHaveBeenCalled();
    expect(await e.logged()).toEqual([]);
    expect((await e.row()).status).not.toBe("published");
  });

  it("with consent live, a copy dated long after the send is not credited", async () => {
    const e = await unanswered();
    await e.googleShows(e.text, at(5 * HOUR));
    e.clock.now = at(6 * HOUR);
    await e.retry();
    expect(e.notifyPosted).not.toHaveBeenCalled();
    expect(await e.logged()).toEqual([]);
    expect((await e.row()).status).toBe("rejected");
  });

  it("with no reply time from Google, ops confirms: no log row and no notice", async () => {
    const e = await unanswered();
    await e.googleShows(e.text, null);
    e.clock.now = LATER;
    await e.retry();
    expect(events(e)).toContain("review_reply.attempt_needs_confirmation");
    expect(e.notifyPosted).not.toHaveBeenCalled();
    expect(await e.logged()).toEqual([]);
    expect(await open(e)).toHaveLength(1);
  });
});

describe("the record of a send", () => {
  it("refuses to send over another send's record (item 1)", async () => {
    const e = await unanswered();
    const [first] = await open(e);
    await e.replies.attempts.close(SLUG, R1);
    await e.replies.attempts.open({ ...first!, textHash: "b".repeat(64) });
    await e.retry();
    expect(e.gbp.writes).toEqual([]);
  });

  it("logs a recovered post against the grant in force at the send (item 2)", async () => {
    const e = await recoveryEnv();
    await e.lost();
    const sent = (await open(e))[0]!.grantId;
    await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
    await e.gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: OWNER, grantedAt: at(60_000), method: "portal_toggle", evidence: "again" });
    e.clock.now = LATER;
    await e.retry();
    expect((await e.logged())[0]!.consentGrantId).toBe(sent);
  });

  it("is not written when the notice cannot be queued (switch-on item 2)", async () => {
    const e = await recoveryEnv();
    const ready = async () => {
      throw new Error("outbox down");
    };
    e.deps.gbp = { getReview: e.gbp.getReview, replyToReview: e.gbp.replyToReview, ready } as unknown as Env["deps"]["gbp"];
    expect(await e.approve()).toBe("post_failed");
    expect(await open(e)).toEqual([]);
    expect(e.gbp.writes).toEqual([]);
  });

  it("is removed and nothing sent when consent goes while it is written (item 3)", async () => {
    const e = await recoveryEnv();
    const write = e.replies.attempts.open.bind(e.replies.attempts);
    vi.spyOn(e.replies.attempts, "open").mockImplementation(async (a) => {
      const done = await write(a);
      await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
      return done;
    });
    expect(await e.approve()).toBe("post_failed");
    expect(e.gbp.writes).toEqual([]);
    expect(await open(e)).toEqual([]);
  });

  it("is kept when the first post's log write fails, and logged later without a read (item 6)", async () => {
    let failing = true;
    const e = await recoveryEnv({ failLogAction: () => failing });
    expect(await e.approve()).toBe("posted");
    expect(await open(e)).toMatchObject([{ confirmedAt: NOW.toISOString() }]);
    failing = false;
    const read = vi.spyOn(e.gbp, "getReview");
    e.clock.now = LATER;
    await e.retry();
    expect(read).not.toHaveBeenCalled();
    expect(await e.logged()).toHaveLength(1);
    expect((await e.row()).actionLogId).toBeTruthy();
    expect(await open(e)).toEqual([]);
    expect(e.gbp.writes).toHaveLength(1);
  });

  it("is kept until the notice is queued (item 7)", async () => {
    const e = await recoveryEnv();
    e.notifyPosted.mockResolvedValueOnce(false as never);
    expect(await e.approve()).toBe("posted");
    expect(await open(e)).toHaveLength(1);
    e.clock.now = LATER;
    await e.retry();
    expect(e.notifyPosted).toHaveBeenCalledTimes(2);
    expect(await e.logged()).toHaveLength(1);
    expect(await open(e)).toEqual([]);
  });
});

describe("the last read before a revoke", () => {
  it("records a reply that landed, then revokes", async () => {
    const e = await recoveryEnv();
    await e.lost();
    expect(await turnOffReplies(SLUG, e.deps)).toBe("consent_off");
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledTimes(1);
    expect(await open(e)).toEqual([]);
  });

  it("does not hold the revoke for Google's answer", async () => {
    const e = await recoveryEnv();
    await e.lost();
    let answer = () => {};
    const read = vi.spyOn(e.gbp, "getReview").mockImplementation((_ref, _reviewId, opts) => {
      opts?.beforeSend?.();
      return new Promise((_done, fail) => (answer = () => fail(new Error("slow"))));
    });
    const revoke = vi.spyOn(e.gbpStore, "revokeGrants");
    const off = turnOffReplies(SLUG, e.deps);
    await vi.waitFor(() => expect(revoke).toHaveBeenCalled());
    expect(read).toHaveBeenCalledTimes(1);
    answer();
    await off;
    expect(await open(e)).toHaveLength(1);
    expect(events(e)).toContain("review_reply.attempt_unconfirmed");
  });

  it("asks nothing when the lookup is too slow to finish before the revoke", async () => {
    const e = await recoveryEnv();
    await e.lost();
    vi.useFakeTimers();
    let done = (_v: never[]) => {};
    vi.spyOn(e.replies.attempts, "list").mockImplementationOnce(() => new Promise((r) => (done = r)));
    const read = vi.spyOn(e.gbp, "getReview");
    const started = beginLastRead(SLUG, { gbpStore: e.gbpStore, deps: e.deps });
    await vi.advanceTimersByTimeAsync(LAST_READ_PREPARE_MS);
    await (await started)();
    done([]);
    vi.useRealTimers();
    expect(read).not.toHaveBeenCalled();
  });

  it("runs on a disconnect, before the connection is revoked", async () => {
    const e = await recoveryEnv();
    await e.lost();
    const read = vi.spyOn(e.gbp, "getReview");
    const revoke = vi.spyOn(e.gbpStore, "revokeConnection");
    await disconnectManager(SLUG, { store: e.gbpStore, adapters: () => ({ gbp: e.gbp, manager: { removeManager: async () => {} } }) as never, now: () => NOW, lastRead: { deps: e.deps } });
    expect(read.mock.invocationCallOrder[0]!).toBeLessThan(revoke.mock.invocationCallOrder[0]!);
    expect(await e.logged()).toHaveLength(1);
    expect(await open(e)).toEqual([]);
  });
});

describe("the last read never leaves after the revoke", () => {
  it("drops a read whose token is not in hand when the revoke starts", async () => {
    const e = await recoveryEnv();
    await e.lost();
    let token = () => {};
    let sent = false;
    vi.spyOn(e.gbp, "getReview").mockImplementation(async (_ref, _reviewId, opts) => {
      await new Promise<void>((done) => (token = done));
      if (opts?.beforeSend && !(await opts.beforeSend())) throw new Error("dropped");
      sent = true;
      throw new Error("sent");
    });
    const revoke = vi.spyOn(e.gbpStore, "revokeGrants");
    vi.useFakeTimers();
    const off = turnOffReplies(SLUG, e.deps);
    await vi.advanceTimersByTimeAsync(LAST_READ_PREPARE_MS);
    await vi.waitFor(() => expect(revoke).toHaveBeenCalled());
    token();
    await vi.advanceTimersByTimeAsync(LAST_READ_TOTAL_MS);
    await off;
    vi.useRealTimers();
    expect(sent).toBe(false);
    expect(await open(e)).toHaveLength(1);
    expect(events(e)).toContain("review_reply.attempt_unconfirmed");
  });

  it("records the removal request before waiting on a slow read, and caps the wait", async () => {
    const e = await recoveryEnv();
    await e.lost();
    vi.spyOn(e.gbp, "getReview").mockImplementation(async (_ref, _reviewId, opts) => {
      opts?.beforeSend?.();
      return new Promise(() => {});
    });
    // Recording never returns either: only the cap ends the wait.
    vi.spyOn(e.replies.attempts, "claim").mockImplementation(() => new Promise(() => {}));
    const removeManager = vi.fn(async () => {});
    vi.useFakeTimers();
    let ended = false;
    const run = disconnectManager(SLUG, { store: e.gbpStore, adapters: () => ({ gbp: e.gbp, manager: { removeManager } }) as never, now: () => NOW, lastRead: { deps: e.deps } }).then(() => (ended = true));
    await vi.advanceTimersByTimeAsync(100);
    expect((await e.gbpStore.tenantInvites(SLUG)).every((i) => i.removeRequestedAt)).toBe(true);
    expect(ended).toBe(false);
    expect(removeManager).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(LAST_READ_TOTAL_MS);
    await run;
    vi.useRealTimers();
    expect(removeManager).toHaveBeenCalled();
  });
});

describe("an attempt is never cleared quietly (item 4)", () => {
  it("alerts when the reply never showed", async () => {
    const e = await unanswered();
    e.clock.now = at(25 * HOUR);
    await e.retry();
    expect(events(e)).toContain("review_reply.attempt_not_found");
  });

  it("alerts and keeps the attempt held when the same words are there from another time", async () => {
    const e = await unanswered();
    await e.googleShows(e.text, at(3 * HOUR));
    e.clock.now = at(25 * HOUR);
    await e.retry();
    expect(events(e)).toContain("review_reply.attempt_outside_window");
    expect(await e.logged()).toEqual([]);
    expect(await open(e)).toHaveLength(1);
    e.clock.now = at(10 * DAY);
    const post = vi.spyOn(e.gbp, "replyToReview");
    await e.retry();
    expect(post).not.toHaveBeenCalled();
    expect(await open(e)).toHaveLength(1);
  });
});

describe("the 30-day limit (item 3)", () => {
  it("tells ops from day 23, removes at day 29, and keeps a row whose alert fails", async () => {
    const e = await unanswered();
    const alert = vi.fn();
    expect(await expireAttempts(e.replies.attempts, at(22 * DAY), alert)).toBe(0);
    expect(await expireAttempts(e.replies.attempts, at(23 * DAY), alert)).toBe(1);
    expect(alert).toHaveBeenLastCalledWith({ event: "review_reply.attempt_expiring", tenant: SLUG, review: R1 });
    const broken = () => {
      throw new Error("alert down");
    };
    await expect(expireAttempts(e.replies.attempts, at(29 * DAY), broken)).rejects.toThrow("alert down");
    expect(await open(e)).toHaveLength(1);
    expect(await expireAttempts(e.replies.attempts, at(29 * DAY), alert)).toBe(1);
    expect(alert).toHaveBeenLastCalledWith({ event: "review_reply.attempt_expired", tenant: SLUG, review: R1 });
    expect(await open(e)).toEqual([]);
  });

  it("a row just short of the limit at one daily run is gone by the next, inside 30 days", async () => {
    const e = await unanswered();
    const justShort = ATTEMPT_RETENTION_DAYS * DAY - 1;
    await expireAttempts(e.replies.attempts, at(justShort), vi.fn());
    expect(await open(e)).toHaveLength(1);
    expect(justShort + DAY).toBeLessThan(30 * DAY);
    await expireAttempts(e.replies.attempts, at(justShort + DAY), vi.fn());
    expect(await open(e)).toEqual([]);
  });

  it("reaches ops with the switches off", async () => {
    expect(await runReviewPostBatch({ enabled: false, expire: async () => 2 } as never)).toMatchObject({ status: "ran", posted: 0, failed: 2 });
  });
});

describe("the last read and the delete (switch-on item 3 on PR #945)", () => {
  /** A lost answer on the reply grant alone, and what each step did, in order. */
  async function ordered() {
    const e = await unanswered();
    await e.gbpStore.revokeGrants(SLUG, ["site_reviews"], NOW);
    const steps: string[] = [];
    const get = e.gbp.getReview;
    vi.spyOn(e.gbp, "getReview").mockImplementation((ref, id, opts) => {
      const answer = get(ref, id, opts);
      steps.push("read");
      return answer;
    });
    const revoke = e.gbpStore.revokeGrants.bind(e.gbpStore);
    vi.spyOn(e.gbpStore, "revokeGrants").mockImplementation(async (...args) => {
      steps.push("revoke");
      await revoke(...args);
    });
    const close = e.replies.attempts.close.bind(e.replies.attempts);
    vi.spyOn(e.replies.attempts, "close").mockImplementation(async (...args) => {
      steps.push("recorded");
      await close(...args);
    });
    const remove = e.gbpStore.deleteReviews.bind(e.gbpStore);
    vi.spyOn(e.gbpStore, "deleteReviews").mockImplementation(async (...args) => {
      steps.push("delete");
      await remove(...args);
    });
    const left = async () => (await e.gbpStore.reviews((await e.gbpStore.connections(SLUG))[0]!.id)).length;
    return { e, steps, left };
  }

  const leftPlan = (e: Env) => sweepReplyContent({ gbpStore: e.gbpStore, replies: e.replies, subscription: async () => ({ state: "active", tier: "growth" }), planAllows: async () => false, packOf: async () => null, alert: e.alert, now: () => e.clock.now, reading: e.deps });

  it.each([
    ["the turn-off", (e: Env) => turnOffReplies(SLUG, e.deps)],
    ["the daily sweep", leftPlan],
  ])("on %s: read, revoke, record, delete", async (_name, run) => {
    const { e, steps, left } = await ordered();
    await e.googleShows(e.text, at(60_000));
    e.clock.now = LATER;
    await run(e);
    expect(steps.filter((s, i) => steps.indexOf(s) === i)).toEqual(["read", "revoke", "recorded", "delete"]);
    expect(steps.lastIndexOf("read")).toBeLessThan(steps.indexOf("revoke"));
    expect(await e.logged()).toHaveLength(1);
    expect(await left()).toBe(0);
  });

  it("deletes even when the read fails, and keeps the record of the try", async () => {
    const { e, left } = await ordered();
    e.gbp.failNext("unavailable");
    expect(await turnOffReplies(SLUG, e.deps)).toBe("consent_off");
    expect(await left()).toBe(0);
    expect(await open(e)).toHaveLength(1);
    expect(events(e)).toContain("review_reply.attempt_unconfirmed");
  });
});

describe("a turn-off and the next post", () => {
  /** A free approval given while posting is off, so nothing is sent yet. */
  async function approved(): Promise<Env> {
    const e = await recoveryEnv();
    Object.assign(e.deps, { publishEnabled: false });
    expect(await e.approve()).toBe("approved");
    Object.assign(e.deps, { publishEnabled: true });
    return e;
  }
  const offAndOn = async (e: Env, when: Date) => {
    await e.gbpStore.revokeGrants(SLUG, ["reviews"], when);
    await e.gbpStore.grant({ tenantSlug: SLUG, class: "reviews", grantedBy: OWNER, grantedAt: when, method: "portal_toggle", evidence: "test" });
  };

  it.each([
    ["turned off", (e: Env) => e.gbpStore.revokeGrants(SLUG, ["reviews"], at(0))],
    ["turned off and on again", (e: Env) => offAndOn(e, at(1))],
  ])("asks Google nothing when replies are %s just before the pre-post read", async (_how, change) => {
    const e = await approved();
    const read = vi.spyOn(e.gbp, "getReview");
    const post = vi.spyOn(e.gbp, "replyToReview");
    Object.assign(e.deps, { gbp: { ready: async () => void (await change(e)), getReview: e.gbp.getReview.bind(e.gbp), replyToReview: e.gbp.replyToReview.bind(e.gbp) } });
    await e.retry();
    expect(read).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
  });

  it("does not post an approval given before the current grant; the owner approves again", async () => {
    const e = await approved();
    await offAndOn(e, at(HOUR));
    e.clock.now = at(2 * HOUR);
    const read = vi.spyOn(e.gbp, "getReview");
    const post = vi.spyOn(e.gbp, "replyToReview");
    await e.retry();
    expect(read).not.toHaveBeenCalled();
    expect(post).not.toHaveBeenCalled();
    expect(await e.row()).toMatchObject({ status: "drafted", approvedAt: null, approvedBy: null });
    expect(await e.approve()).toBe("posted");
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("shows an approval given before the current grant as an ordinary draft, and it can be edited", async () => {
    const e = await approved();
    await offAndOn(e, at(HOUR));
    e.clock.now = at(2 * HOUR);
    const view = await ownerReplyView(SLUG, COMMAND, e.deps);
    expect(view.kind === "ready" && view.pending.find((i) => i.reviewId === R1)).toMatchObject({ status: "drafted", approvedAt: null });
    expect(await editReply(SLUG, COMMAND, { ...act, text: e.text }, e.deps)).toBe("saved");
    expect(await e.row()).toMatchObject({ status: "drafted", approvedAt: null });
  });
});

describe("the recovery read asks for consent after the notice check", () => {
  it.each([
    ["turned off during the check", true],
    ["still on", false],
  ])("replies %s", async (_how, off) => {
    const e = await unanswered();
    e.clock.now = LATER;
    const read = vi.spyOn(e.gbp, "getReview");
    const ready = async () => void (off && (await e.gbpStore.revokeGrants(SLUG, ["reviews"], LATER)));
    Object.assign(e.deps, { gbp: { ready, getReview: e.gbp.getReview.bind(e.gbp), replyToReview: e.gbp.replyToReview.bind(e.gbp) } });
    const [attempt] = await open(e);
    const ctx = { gbpStore: e.gbpStore, replies: e.replies, gbp: e.deps.gbp, now: LATER, deps: e.deps, alert: e.alert };
    const outcome = await resolveAttempt(attempt!, ctx);
    if (off) {
      expect(outcome).toBe("held");
      expect(read).not.toHaveBeenCalled();
      expect(events(e)).toContain("review_reply.attempt_unconfirmed");
    } else {
      expect(read).toHaveBeenCalledTimes(1);
    }
    expect(await open(e)).toHaveLength(1);
  });

  it("reads with readNow where the poster has one, so the check is not run twice", async () => {
    const e = await unanswered();
    e.clock.now = LATER;
    const getReview = vi.fn(e.gbp.getReview.bind(e.gbp));
    const readNow = vi.fn(e.gbp.getReview.bind(e.gbp));
    const [attempt] = await open(e);
    await resolveAttempt(attempt!, { gbpStore: e.gbpStore, replies: e.replies, gbp: { getReview, readNow, replyToReview: e.gbp.replyToReview.bind(e.gbp) }, now: LATER, deps: e.deps, alert: e.alert });
    expect(readNow).toHaveBeenCalledTimes(1);
    expect(getReview).not.toHaveBeenCalled();
  });
});

/** A turn-off that lands while the adapter is fetching its token, before it asks `beforeSend`. */
function turnedOffInFlight(e: Env, call: "getReview" | "replyToReview") {
  const off = () => e.gbpStore.revokeGrants(SLUG, ["reviews"], e.clock.now);
  const sent = { getReview: 0, replyToReview: 0 };
  const gbp = {
    getReview: async (...[ref, id, opts]: Parameters<Env["gbp"]["getReview"]>) => {
      if (call === "getReview") await off();
      const review = await e.gbp.getReview(ref, id, opts);
      sent.getReview++;
      return review;
    },
    replyToReview: async (...[args, opts]: Parameters<Env["gbp"]["replyToReview"]>) => {
      if (call === "replyToReview") await off();
      await e.gbp.replyToReview(args, opts);
      sent.replyToReview++;
    },
  };
  return { gbp, sent };
}

describe("turned off while the token is fetched", () => {
  it.each(["getReview", "replyToReview"] as const)("posting: %s does not go out, and no attempt is left open", async (call) => {
    const e = await recoveryEnv();
    const { gbp, sent } = turnedOffInFlight(e, call);
    Object.assign(e.deps, { gbp });
    expect(await e.approve()).toBe("post_failed");
    expect(sent[call]).toBe(0);
    expect(e.gbp.writes).toHaveLength(0);
    expect(await open(e)).toEqual([]);
  });

  it("recovery: the read does not go out, and ops is told", async () => {
    const e = await unanswered();
    e.clock.now = LATER;
    const { gbp, sent } = turnedOffInFlight(e, "getReview");
    const [attempt] = await open(e);
    expect(await resolveAttempt(attempt!, { gbpStore: e.gbpStore, replies: e.replies, gbp, now: LATER, deps: e.deps, alert: e.alert })).toBe("held");
    expect(sent.getReview).toBe(0);
    expect(events(e)).toContain("review_reply.attempt_unconfirmed");
  });
});

describe("a review whose read keeps failing", () => {
  it.each([
    ["within the wait", HOUR, false],
    ["after it", 3 * DAY, true],
  ])("%s", async (_when, later, told) => {
    const e = await unanswered();
    const [attempt] = await open(e);
    const now = at(later);
    e.gbp.failNextReviewRead("unavailable");
    expect(await resolveAttempt(attempt!, { gbpStore: e.gbpStore, replies: e.replies, gbp: e.gbp, now, deps: e.deps, alert: e.alert })).toBe("unresolved");
    const lines = e.alert.mock.calls.map((c) => c[0]).filter((l) => l.event === "review_reply.attempt_unreadable");
    expect(lines).toEqual(told ? [{ event: "review_reply.attempt_unreadable", tenant: SLUG, review: R1 }] : []);
  });
});

describe("the last read asks again with the token in hand", () => {
  it("is dropped when the replies grant went while the token was fetched", async () => {
    const e = await recoveryEnv();
    await e.lost();
    let sent = false;
    vi.spyOn(e.gbp, "getReview").mockImplementation(async (_ref, _reviewId, opts) => {
      await e.gbpStore.revokeGrants(SLUG, ["reviews"], NOW);
      if (opts?.beforeSend && !(await opts.beforeSend())) throw new Error("dropped");
      sent = true;
      throw new Error("sent");
    });
    await (await beginLastRead(SLUG, { gbpStore: e.gbpStore, deps: e.deps }))();
    expect(sent).toBe(false);
  });
});
