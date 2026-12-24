import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { GbpError } from "@/lib/providers/gbp";
import type { GbpProvider } from "@/lib/providers/types";
import { memoryGbpStore, type GbpStore } from "./store";
import { previewProfileSync, syncProfile, syncReviews, type SyncDeps, type UnrecordedWrite } from "./sync";
import { connectedManager, noticeReady, SLUG } from "./testing";
import { memoryProfileWriteAttemptStore, type ProfileWriteAttemptStore } from "./write-attempts";
import { settleProfileWrites, WRITE_RECHECK_MS, WRITE_SETTLE_AFTER_MS } from "./write-recovery";

/** Issue #64: a profile write whose answer is lost, and consent asked again with the token in hand. */

const NOW = new Date("2026-12-20T15:00:00Z");
const hours = { mon: "8:00-17:00", tue: "8:00-17:00", wed: "8:00-17:00", thu: "8:00-17:00", fri: "8:00-18:00", sat: "closed", sun: "closed" };

async function setup(store: GbpStore = memoryGbpStore()) {
  const { connection, gbp } = await connectedManager({ store, now: NOW });
  const attempts = memoryProfileWriteAttemptStore();
  const alerts: Record<string, string>[] = [];
  const notices: UnrecordedWrite[] = [];
  const args = { connection, facts: { phone: "313-555-0142", hours, serviceArea: [], services: [] }, confirmed: new Set(["hours"]) };
  const deps: SyncDeps = { enabled: true, store, gbp, attempts, noticeReady, now: () => NOW, alert: (l) => void alerts.push(l) };
  const preview = await previewProfileSync(args, deps);
  if (preview.status !== "preview") throw new Error("expected a plan");
  const run = (over: Partial<SyncDeps> = {}) => syncProfile({ ...args, approvedPlanId: preview.planId }, { ...deps, ...over });
  const settle = (afterMs: number, provider: GbpProvider = gbp) =>
    settleProfileWrites({
      enabled: true,
      store,
      attempts,
      gbp: () => provider,
      now: () => new Date(NOW.getTime() + afterMs),
      queueNotice: async (n) => (notices.push(n), true),
      alert: (l) => void alerts.push(l),
    });
  const events = () => alerts.map((a) => a.event);
  return { store, connection, gbp, attempts, args, deps, run, settle, notices, events };
}

/** The write lands at Google and the answer never comes back. */
function loseAnswer(gbp: GbpProvider) {
  const real = gbp.updateInfo.bind(gbp);
  return vi.spyOn(gbp, "updateInfo").mockImplementationOnce(async (input, opts) => {
    await real(input, opts);
    throw new GbpError("unavailable", "no answer");
  });
}

describe("a profile write whose answer is lost", () => {
  it("is on record before the call, alerts ops, and is never sent again", async () => {
    const e = await setup();
    const update = loseAnswer(e.gbp);
    await expect(e.run()).rejects.toThrow("no answer");
    expect(e.attempts.all).toBeDefined();
    expect(await e.attempts.all()).toHaveLength(1);
    expect(e.events()).toContain("gbp.profile_sync.write_unclear");
    expect(await e.run()).toEqual({ status: "refused", reason: "unsettled_write" });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("is settled by reading: logged once, the owner's notice queued, the record removed", async () => {
    const e = await setup();
    loseAnswer(e.gbp);
    await expect(e.run()).rejects.toThrow("no answer");
    const writes = e.gbp.writes.length;
    expect(await e.settle(WRITE_SETTLE_AFTER_MS - 1)).toEqual({ recorded: 0, dropped: 0, unclear: 0 });
    expect(await e.settle(WRITE_SETTLE_AFTER_MS)).toEqual({ recorded: 1, dropped: 0, unclear: 0 });
    expect(e.gbp.writes).toHaveLength(writes);
    expect(await e.store.actions(SLUG)).toHaveLength(1);
    expect(e.notices).toEqual([expect.objectContaining({ slug: SLUG, at: NOW })]);
    expect(await e.attempts.all()).toEqual([]);
  });

  it("that never shows on Google stays unclear for a day, then goes with an alert", async () => {
    const e = await setup();
    vi.spyOn(e.gbp, "updateInfo").mockRejectedValueOnce(new GbpError("unavailable", "no answer"));
    await expect(e.run()).rejects.toThrow();
    expect(await e.settle(WRITE_SETTLE_AFTER_MS)).toEqual({ recorded: 0, dropped: 0, unclear: 1 });
    expect(await e.settle(WRITE_RECHECK_MS)).toEqual({ recorded: 0, dropped: 1, unclear: 0 });
    expect(e.events()).toContain("gbp.profile_sync.attempt_not_found");
    expect(await e.store.actions(SLUG)).toEqual([]);
    expect(e.notices).toEqual([]);
  });

  it("is not read once the consent is withdrawn", async () => {
    const e = await setup();
    loseAnswer(e.gbp);
    await expect(e.run()).rejects.toThrow("no answer");
    await e.store.revokeGrants(SLUG, ["profile_info"], NOW);
    const read = vi.spyOn(e.gbp, "getLocation");
    expect(await e.settle(WRITE_SETTLE_AFTER_MS)).toMatchObject({ unclear: 1 });
    expect(read).not.toHaveBeenCalled();
  });

  it("a plain refusal leaves no record", async () => {
    const e = await setup();
    vi.spyOn(e.gbp, "updateInfo").mockRejectedValueOnce(new GbpError("unauthorized", "no", 403));
    await expect(e.run()).rejects.toThrow("no");
    expect(await e.attempts.all()).toEqual([]);
  });

  it("that lands with no log row, and whose notice cannot be queued, alerts ops", async () => {
    const e = await setup();
    vi.spyOn(e.store, "logAction").mockRejectedValueOnce(new Error("db down"));
    await expect(e.run({ queueUnrecorded: async () => false })).rejects.toThrow();
    expect(e.events()).toContain("gbp.profile_sync.notice_not_queued");
    expect(await e.attempts.all()).toEqual([expect.objectContaining({ confirmedAt: NOW.toISOString() })]);
  });

  it("with no table to record it, nothing is sent and Google is not read", async () => {
    const e = await setup();
    const read = vi.spyOn(e.gbp, "getLocation");
    const missing: ProfileWriteAttemptStore = { ...e.attempts, check: async () => "no_table" };
    expect(await e.run({ attempts: missing })).toEqual({ status: "refused", reason: "no_record" });
    expect(read).not.toHaveBeenCalled();
    expect(e.gbp.writes).toEqual([]);
  });
});

/** The grant goes while the token is being fetched. */
function revokeDuringToken<K extends "updateInfo" | "getLocation" | "listReviews">(gbp: GbpProvider, method: K, revoke: () => Promise<unknown>) {
  const real = gbp[method].bind(gbp) as (...a: unknown[]) => Promise<unknown>;
  vi.spyOn(gbp, method).mockImplementation((async (...a: unknown[]) => {
    await revoke();
    return real(...a);
  }) as never);
}

describe("consent is asked again with the token in hand", () => {
  const off = (e: Awaited<ReturnType<typeof setup>>, cls: "profile_info" | "site_reviews") => () => e.store.revokeGrants(SLUG, [cls], NOW);

  it("drops a profile write, and leaves no record of it", async () => {
    const e = await setup();
    revokeDuringToken(e.gbp, "updateInfo", off(e, "profile_info"));
    expect(await e.run()).toEqual({ status: "refused", reason: "no_consent" });
    expect(e.gbp.writes).toEqual([]);
    expect(await e.attempts.all()).toEqual([]);
  });

  it("drops the profile read of a preview", async () => {
    const e = await setup();
    revokeDuringToken(e.gbp, "getLocation", off(e, "profile_info"));
    expect(await previewProfileSync(e.args, e.deps)).toEqual({ status: "refused", reason: "no_consent" });
  });

  it("drops a review sync's read", async () => {
    const e = await setup();
    let answered = false;
    const real = e.gbp.listReviews.bind(e.gbp);
    vi.spyOn(e.gbp, "listReviews").mockImplementation(async (...a) => {
      await off(e, "site_reviews")();
      const out = await real(...a);
      answered = true;
      return out;
    });
    expect(await syncReviews(e.connection, e.deps)).toEqual({ status: "refused", reason: "no_consent" });
    expect(answered).toBe(false);
  });
});

describe("migration 0091", () => {
  const dir = join(process.cwd(), "supabase", "migrations");
  const file = "0091_profile_write_attempts.sql";

  it("is the only 0091, is marked unapplied, and locks the table to the service role", () => {
    expect(readdirSync(dir).filter((f) => f.startsWith("0091"))).toEqual([file]);
    const sql = readFileSync(join(dir, file), "utf8");
    for (const part of ["NOT APPLIED", "#64", "-- DOWN", "enable row level security", "revoke all"]) expect(sql).toContain(part);
  });
});
