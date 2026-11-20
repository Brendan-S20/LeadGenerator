import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { filesMagicLinkUseStore } from "@/app/_lib/accounts/magic-link-use";
import { takeSlot } from "@/app/_lib/accounts/throttle";
import { fakeDb } from "@/lib/providers/db/fake";
import { LEAD_VISITOR_WINDOW_SECONDS } from "./handler";
import {
  filesThrottleSweep,
  LEAD_THROTTLE_CODE_RETENTION_DAYS,
  runThrottleSweep,
  THROTTLE_SWEEP_EVERY_HOURS,
} from "./throttle-sweep";

/**
 * The throttle-row sweep owed since 0015 (compliance ll3b, P7b: "it is
 * deleted within {days} days"; the sweep, with its period pinned by test, is
 * a lead switch-on condition). Expired throttle slots are deleted by the daily
 * cron, so a visitor's IP-derived code lives at most its window plus one
 * sweep interval. `{days}` in the notice is LEAD_THROTTLE_CODE_RETENTION_DAYS.
 */

const HOUR_MS = 3_600_000;

describe("the throttle-row sweep and its pinned period", () => {
  it("{days} covers the longest a visitor code can live: its window plus one sweep interval", () => {
    expect(LEAD_VISITOR_WINDOW_SECONDS).toBe(3600);
    expect(THROTTLE_SWEEP_EVERY_HOURS).toBe(24);
    const worstMs = LEAD_VISITOR_WINDOW_SECONDS * 1000 + THROTTLE_SWEEP_EVERY_HOURS * HOUR_MS;
    expect(worstMs).toBeLessThanOrEqual(LEAD_THROTTLE_CODE_RETENTION_DAYS * 24 * HOUR_MS);
    expect(LEAD_THROTTLE_CODE_RETENTION_DAYS).toBe(2);
  });

  it("the sweep runs on that interval: vercel.json calls the cron once a day", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const schedule = vercel.crons.find((c) => c.path === "/api/cron/leads-purge")?.schedule ?? "";
    expect(schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
    expect(THROTTLE_SWEEP_EVERY_HOURS).toBe(24);
  });

  it("files mode deletes slots past their expiry and keeps live ones", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nl-sweep-"));
    const store = filesMagicLinkUseStore(dir);
    const t0 = new Date("2026-10-01T10:15:00Z");
    expect((await takeSlot({ key: "lead:visitor:abc", limit: 3, windowSeconds: 3600 }, { now: t0, store })).ok).toBe(true);
    expect((await takeSlot({ key: "lead:tenant:x", limit: 30, windowSeconds: 86400 }, { now: t0, store })).ok).toBe(true);
    writeFileSync(join(dir, "not-a-slot.txt"), "x");
    const sweep = filesThrottleSweep([dir]);
    // An hour later the visitor slot's window has ended; the day slot has not.
    expect(await runThrottleSweep(sweep, new Date("2026-10-01T11:00:01Z"))).toEqual({ status: "swept", deleted: 1 });
    expect(readdirSync(dir).filter((n) => n.endsWith(".json"))).toHaveLength(1);
    expect(await runThrottleSweep(sweep, new Date("2026-10-02T00:00:01Z"))).toEqual({ status: "swept", deleted: 1 });
    expect(readdirSync(dir).filter((n) => n.endsWith(".json"))).toHaveLength(0);
    expect(existsSync(join(dir, "not-a-slot.txt"))).toBe(true);
    // A missing directory is nothing to sweep.
    expect(await runThrottleSweep(filesThrottleSweep([join(dir, "nope")]), new Date())).toEqual({ status: "swept", deleted: 0 });
  });

  it("no sweep available is reported as such; a throw is a failure with the class only", async () => {
    expect(await runThrottleSweep(null, new Date())).toEqual({ status: "unavailable" });
    const broken = { deleteExpired: async () => { throw new TypeError("disk on fire at 203.0.113.9"); } };
    expect(await runThrottleSweep(broken, new Date())).toEqual({ status: "failed", error: "TypeError" });
  });

  it("postgres's join point (0068): magicLinkUses.deleteExpired drops rows at or past expiry and keeps live ones", async () => {
    const db = fakeDb();
    const now = "2026-11-20T04:30:00.000Z";
    expect(await db.magicLinkUses.consume("a".repeat(64), "2026-11-20T04:00:00.000Z")).toBe(true);
    expect(await db.magicLinkUses.consume("b".repeat(64), now)).toBe(true);
    expect(await db.magicLinkUses.consume("c".repeat(64), "2026-11-20T05:00:00.000Z")).toBe(true);
    const table = { deleteExpired: (at: Date) => db.magicLinkUses.deleteExpired(at.toISOString()) };
    expect(await runThrottleSweep(table, new Date(now))).toEqual({ status: "swept", deleted: 2 });
    // The live row stays: a repeat consume of it is still a second use.
    expect(await db.magicLinkUses.consume("c".repeat(64), "2026-11-20T05:00:00.000Z")).toBe(false);
    expect(await runThrottleSweep(table, new Date(now))).toEqual({ status: "swept", deleted: 0 });
    await expect(db.magicLinkUses.deleteExpired("not a time")).rejects.toMatchObject({ kind: "invalid_request" });
  });
});
