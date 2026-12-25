import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { inMemoryOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { OPS_SETTLE_USAGE, settleByHand } from "./ops-settle";
import { claimOf } from "./store";
import { R1, recoveryEnv } from "./recovery-testing";
import { SLUG } from "./testing";

/** Issue #69: the operator settles an unconfirmed attempt by hand. No call to Google. */

const HOUR = 3_600_000;
const WHO = ["--operator", "Sam Field", "--reason", "seen_on_profile"];

const WHO_NOT = ["--operator", "Sam Field", "--reason", "not_on_profile"];

async function held() {
  const e = await recoveryEnv();
  await e.lost();
  const lines: string[] = [];
  const read = vi.spyOn(e.gbp, "getReview");
  const accounts = inMemoryOpsAccounts();
  const operator = await accounts.createOperator({ displayName: "Sam Field", secretScrypt: "x" });
  const audit = vi.spyOn(accounts, "appendAudit");
  const bare = (...args: string[]) => settleByHand(args, { gbpStore: e.gbpStore, replies: e.replies, deps: e.deps, now: e.deps.now, accounts, out: (l) => lines.push(l) });
  /** A settling verb carries the operator and the reason; `list` takes neither. */
  const run = (...args: string[]) => bare(...args, ...(args[0] === "list" ? [] : args[0] === "not-posted" ? WHO_NOT : WHO));
  const sentAt = e.clock.now.getTime();
  const after = (ms: number) => (e.clock.now = new Date(sentAt + ms));
  after(HOUR);
  return { ...e, lines, read, run, bare, after, accounts, operator, audit };
}

describe("review-attempts", () => {
  it("lists what is open", async () => {
    const e = await held();
    expect(await e.run("list", SLUG)).toBe(0);
    expect(e.lines[0]).toContain(R1);
    expect(e.lines[1]).toBe("1 open");
  });

  it("posted: logs it once, queues the notice and closes it", async () => {
    const e = await held();
    expect(await e.run("posted", SLUG, R1)).toBe(0);
    expect(await e.logged()).toHaveLength(1);
    expect(e.notifyPosted).toHaveBeenCalledTimes(1);
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
    expect(await e.run("posted", SLUG, R1)).toBe(1);
    expect(e.read).not.toHaveBeenCalled();
  });

  it("not-posted: removes the record with no log and no notice", async () => {
    const e = await held();
    e.after(25 * HOUR);
    expect(await e.run("not-posted", SLUG, R1)).toBe(0);
    expect(await e.replies.attempts.list(SLUG)).toEqual([]);
    expect(await e.logged()).toEqual([]);
    expect(e.notifyPosted).not.toHaveBeenCalled();
    expect(e.read).not.toHaveBeenCalled();
  });

  it("refuses not-posted for a write Google accepted, and anything it does not know", async () => {
    const e = await held();
    await e.replies.attempts.mark(SLUG, R1, { confirmedAt: e.clock.now.toISOString() });
    expect(await e.run("not-posted", SLUG, R1)).toBe(1);
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
    expect(await e.run("delete", SLUG, R1)).toBe(2);
    expect(e.lines.at(-1)).toBe(OPS_SETTLE_USAGE);
  });

  it("not-posted: reads the attempt again after the claim, so an acceptance recorded meanwhile is kept", async () => {
    const e = await held();
    e.after(25 * HOUR);
    const claim = e.replies.attempts.claim.bind(e.replies.attempts);
    vi.spyOn(e.replies.attempts, "claim").mockImplementation(async (slug, reviewId, now, until) => {
      const claimed = await claim(slug, reviewId, now, until);
      await e.replies.attempts.mark(slug, reviewId, { confirmedAt: e.clock.now.toISOString() });
      return claimed;
    });
    expect(await e.run("not-posted", SLUG, R1)).toBe(1);
    expect(e.lines).toContain("Google accepted this write. Use posted.");
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
    expect(e.audit).not.toHaveBeenCalled();
  });

  it("needs a live named operator and a listed reason", async () => {
    const e = await held();
    for (const flags of [[], ["--operator", "Sam Field"], ["--reason", "seen_on_profile"], ["--operator", "Sam Field", "--reason", "Dana says it is fine"]]) {
      expect(await e.bare("posted", SLUG, R1, ...flags)).toBe(2);
    }
    expect(await e.bare("posted", SLUG, R1, "--operator", "Nobody", "--reason", "seen_on_profile")).toBe(1);
    await e.accounts.disableOperator(e.operator.id);
    expect(await e.run("posted", SLUG, R1)).toBe(1);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });

  it.each([
    ["posted", "not_on_profile"],
    ["posted", "review_removed"],
    ["not-posted", "seen_on_profile"],
  ])("refuses %s with the reason %s", async (verb, reason) => {
    const e = await held();
    e.after(25 * HOUR);
    expect(await e.bare(verb, SLUG, R1, "--operator", "Sam Field", "--reason", reason)).toBe(2);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });

  it("writes the audit row before changing anything, with no words from the review or the reply", async () => {
    const e = await held();
    const openAtAudit: number[] = [];
    e.audit.mockImplementation(async () => void openAtAudit.push((await e.replies.attempts.list(SLUG)).length));
    const attempt = await e.replies.attempts.get(SLUG, R1);
    expect(await e.run("posted", SLUG, R1)).toBe(0);
    expect(openAtAudit).toEqual([1]);
    expect(e.audit.mock.calls[0]![0]).toEqual({
      operatorId: e.operator.id,
      action: "review_reply.settle_posted",
      target: SLUG,
      detail: { review: createHash("sha256").update(R1).digest("hex").slice(0, 32), reason: "seen_on_profile", operator: "Sam Field", sentAt: attempt!.sentAt, grantId: attempt!.grantId },
    });
  });

  it("changes nothing when the audit row cannot be written", async () => {
    const e = await held();
    e.audit.mockRejectedValue(new Error("db down"));
    await expect(e.run("posted", SLUG, R1)).rejects.toThrow("db down");
    expect(await e.logged()).toEqual([]);
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });

  it("refuses not-posted until 24 hours after the last send", async () => {
    const e = await held();
    e.after(24 * HOUR - 1);
    expect(await e.run("not-posted", SLUG, R1)).toBe(1);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
    e.after(24 * HOUR);
    expect(await e.run("not-posted", SLUG, R1)).toBe(0);
  });

  it("refuses while a post is in progress", async () => {
    const e = await held();
    e.after(25 * HOUR);
    const row = await e.row();
    const approved = { ...row, status: "approved" as const, approvedAt: e.clock.now.toISOString(), updatedAt: e.clock.now.toISOString() };
    await e.replies.swap(row, claimOf(approved, e.clock.now));
    expect((await e.row()).status).toBe("approved");
    expect(await e.run("not-posted", SLUG, R1)).toBe(1);
    expect(e.lines.at(-1)).toContain("in progress");
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.replies.attempts.list(SLUG)).toHaveLength(1);
  });
});
