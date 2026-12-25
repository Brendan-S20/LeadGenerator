import { describe, expect, it, vi } from "vitest";
import { OPS_SETTLE_USAGE, settleByHand } from "./ops-settle";
import { R1, recoveryEnv } from "./recovery-testing";
import { SLUG } from "./testing";

/** Issue #69: the operator settles an unconfirmed attempt by hand. No call to Google. */

async function held() {
  const e = await recoveryEnv();
  await e.lost();
  const lines: string[] = [];
  const read = vi.spyOn(e.gbp, "getReview");
  const run = (...args: string[]) => settleByHand(args, { gbpStore: e.gbpStore, replies: e.replies, deps: e.deps, now: e.deps.now, out: (l) => lines.push(l) });
  e.clock.now = new Date(e.clock.now.getTime() + 3_600_000);
  return { ...e, lines, read, run };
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
});
