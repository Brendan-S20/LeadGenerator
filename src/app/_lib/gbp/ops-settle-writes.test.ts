import { describe, expect, it, vi } from "vitest";
import { inMemoryOpsAccounts } from "@/app/_lib/ops/accounts-db";
import { OPS_SETTLE_WRITES_USAGE, settleWriteByHand } from "./ops-settle-writes";
import { connectedManager, LOCATION, SLUG } from "./testing";
import { memoryProfileWriteAttemptStore, type ProfileWriteAttempt } from "./write-attempts";
import { WRITE_RECHECK_MS, WRITE_SETTLE_AFTER_MS } from "./write-recovery";

/** Issue #64: settling a stuck profile write by hand. Fakes only; nothing here can reach Google. */

const SENT = new Date("2026-12-20T15:00:00Z");
const PHONE = "313-555-0142";

async function setup(over: Partial<ProfileWriteAttempt> = {}, ageMs = WRITE_RECHECK_MS) {
  const { store, connection, gbp } = await connectedManager({ now: SENT });
  const grant = (await store.activeGrant(SLUG, "profile_info"))!;
  const attempts = memoryProfileWriteAttemptStore();
  const attempt: ProfileWriteAttempt = { attemptId: "attempt-1", tenantSlug: SLUG, locationId: connection.ref.locationId, connectionId: connection.id, grantId: grant.id, changes: [{ field: "phone", label: "Phone number", after: PHONE }], attemptedAt: SENT.toISOString(), ...over };
  await attempts.open(attempt);
  const accounts = inMemoryOpsAccounts();
  const operator = await accounts.createOperator({ displayName: "Sam Field", secretScrypt: "x" });
  const audit = vi.spyOn(accounts, "appendAudit");
  const lines: string[] = [];
  const queueNotice = vi.fn(async () => true);
  const run = (args: string) =>
    settleWriteByHand(args.split(" ").map((a) => a.replace("_NAME_", "Sam Field")), { gbpStore: store, attempts, accounts, queueNotice, now: () => new Date(SENT.getTime() + ageMs), out: (l) => void lines.push(l) });
  return { store, gbp, attempts, accounts, operator, audit, lines, queueNotice, run };
}

const cmd = (verb: string, reason: string, id = "attempt-1") => [verb, SLUG, id, "--operator", "_NAME_", "--reason", reason].join(" ");

describe("settling a stuck profile write by hand", () => {
  it("lists ids and times, never a value, a location or a key", async () => {
    const e = await setup();
    expect(await e.run(`list ${SLUG}`)).toBe(0);
    expect(e.lines).toEqual([`attempt-1\tsent ${SENT.toISOString()}`, "1 open"]);
    expect(e.lines.join()).not.toContain(PHONE);
    expect(e.lines.join()).not.toContain(LOCATION);
  });

  it.each([
    ["no operator", `written ${SLUG} attempt-1 --reason seen_on_profile`],
    ["no reason", `written ${SLUG} attempt-1 --operator Sam`],
    ["a reason in free words", cmd("written", "looks-fine")],
    ["a reason that does not fit the verb", cmd("written", "not_on_profile")],
  ])("refuses %s, changing nothing", async (_name, args) => {
    const e = await setup();
    expect(await e.run(args)).toBe(2);
    expect(e.lines).toEqual([OPS_SETTLE_WRITES_USAGE]);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.attempts.all()).toHaveLength(1);
  });

  it("refuses a name that is no live operator", async () => {
    const e = await setup();
    expect(await e.run(`written ${SLUG} attempt-1 --operator Nobody --reason seen_on_profile`)).toBe(1);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.attempts.all()).toHaveLength(1);
  });

  it("changes nothing when the audit row cannot be written", async () => {
    const e = await setup();
    e.audit.mockRejectedValue(new Error("db down"));
    await expect(e.run(cmd("written", "seen_on_profile"))).rejects.toThrow("db down");
    expect(await e.attempts.all()).toHaveLength(1);
    expect(await e.store.actions(SLUG)).toEqual([]);
    expect(e.queueNotice).not.toHaveBeenCalled();
  });

  it("written: audits first with no value, then logs, queues the notice and removes the record, writing nothing to Google", async () => {
    const e = await setup();
    const openAtAudit: number[] = [];
    e.audit.mockImplementation(async () => void openAtAudit.push((await e.attempts.all()).length + (await e.store.actions(SLUG)).length * 10));
    expect(await e.run(cmd("written", "seen_on_profile"))).toBe(0);
    expect(openAtAudit).toEqual([1]);
    expect(e.audit.mock.calls[0]![0]).toMatchObject({ operatorId: e.operator.id, action: "gbp.write.settle_written", target: SLUG, detail: { attempt: "attempt-1", reason: "seen_on_profile" } });
    expect(JSON.stringify(e.audit.mock.calls)).not.toContain(PHONE);
    expect(await e.store.actions(SLUG)).toHaveLength(1);
    expect(e.queueNotice).toHaveBeenCalledTimes(1);
    expect(await e.attempts.all()).toEqual([]);
    expect(e.gbp.writes).toEqual([]);
  });

  it("not-written: removes the record, with no log row and no notice", async () => {
    const e = await setup();
    expect(await e.run(cmd("not-written", "not_on_profile"))).toBe(0);
    expect(e.audit.mock.calls[0]![0]).toMatchObject({ action: "gbp.write.settle_not_written" });
    expect(await e.attempts.all()).toEqual([]);
    expect(await e.store.actions(SLUG)).toEqual([]);
    expect(e.queueNotice).not.toHaveBeenCalled();
  });

  it.each([
    ["not-written for a write Google accepted", { confirmedAt: SENT.toISOString() }, WRITE_RECHECK_MS, cmd("not-written", "owner_confirmed")],
    ["not-written inside 24 hours", {}, WRITE_RECHECK_MS - 1, cmd("not-written", "not_on_profile")],
    ["written while it may be in flight", {}, WRITE_SETTLE_AFTER_MS - 1, cmd("written", "owner_confirmed")],
    ["an id that is not open", {}, WRITE_RECHECK_MS, cmd("written", "owner_confirmed", "attempt-2")],
  ])("refuses %s", async (_name, over, age, args) => {
    const e = await setup(over, age);
    expect(await e.run(args)).toBe(1);
    expect(e.audit).not.toHaveBeenCalled();
    expect(await e.attempts.all()).toHaveLength(1);
  });
});
