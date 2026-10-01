import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { EmailMessage } from "@/lib/providers/email";
import { handleLeadPurgeCron, type LeadPurgeRouteDeps } from "./handler";
import type { LeadPurgeCounts, LeadPurgeOutcome } from "@/app/_lib/leads/purge";
import type { ThrottleSweepOutcome } from "@/app/_lib/leads/throttle-sweep";

/**
 * `GET /api/cron/leads-purge`, ADR-0028 decision 5: the daily retention purge
 * behind CRON_SECRET, and the throttle-row sweep owed since 0015 (ll3b P7b).
 * Counts and a status word only. A failed purge, or a row left past
 * purge_after, sends the `lead_purge_unfinished` alert, built HERE through
 * `buildLeadPurgeAlert` (integrations' O3 constraint: purge.ts names no alert)
 * and answers 500 so the cron log marks it (E5's pattern).
 */

const ENV = { CRON_SECRET: "c".repeat(32), OPS_ALERT_TO: "ops@thenorth.example" };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const SWEPT: ThrottleSweepOutcome = { status: "swept", deleted: 4 };

function deps(purge: (alert: (c: LeadPurgeCounts) => Promise<boolean>) => Promise<LeadPurgeOutcome>, patch: Partial<LeadPurgeRouteDeps> = {}) {
  const sent: EmailMessage[] = [];
  const d: LeadPurgeRouteDeps = {
    env: ENV,
    purge,
    sweep: async () => SWEPT,
    sender: () => ({ send: async (m) => { sent.push(m); } }),
    captureLive: false,
    ...patch,
  };
  return { d, sent };
}

const failing = async (alert: (c: LeadPurgeCounts) => Promise<boolean>): Promise<LeadPurgeOutcome> => {
  const alerted = await alert({ failed: true, pastPurge: null, checkedAt: new Date("2026-10-02T04:30:00Z") });
  return { status: "failed", error: "DbError", alerted };
};

describe("leads purge cron", () => {
  it("refuses without the bearer secret, or with CRON_SECRET unset, before running anything", async () => {
    let ran = 0;
    const counting = async (): Promise<LeadPurgeOutcome> => { ran += 1; return { status: "no_store" }; };
    expect((await handleLeadPurgeCron(null, deps(counting).d)).status).toBe(404);
    expect((await handleLeadPurgeCron("Bearer wrong", deps(counting).d)).status).toBe(404);
    expect((await handleLeadPurgeCron(AUTH, deps(counting, { env: {} }).d)).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("a clean run is 200 with counts only, and sends nothing", async () => {
    const { d, sent } = deps(async () => ({ status: "purged", deleted: 3, shortened: 1, pastPurge: 0 }));
    const res = await handleLeadPurgeCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "purged", deleted: 3, shortened: 1, pastPurge: 0, throttleSweep: SWEPT });
    expect(sent).toEqual([]);
  });

  it("a failed purge sends the lead_purge_unfinished ops alert, counts only, and is a 500", async () => {
    const { d, sent } = deps(failing);
    const res = await handleLeadPurgeCron(AUTH, d);
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ status: "failed", alerted: true });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "ops@thenorth.example", template: "ops_alert", data: { kind: "lead_purge_unfinished", failed: true, count: null } });
  });

  it("rows left past purge_after alert with their count", async () => {
    const { d, sent } = deps(async (alert) => {
      const alerted = await alert({ failed: false, pastPurge: 2, checkedAt: new Date() });
      return { status: "rows_past_purge", deleted: 0, shortened: 0, pastPurge: 2, alerted };
    });
    expect((await handleLeadPurgeCron(AUTH, d)).status).toBe(500);
    expect(sent[0]).toMatchObject({ data: { kind: "lead_purge_unfinished", failed: false, count: 2 } });
  });

  it("with OPS_ALERT_TO unset or no sender, nothing sends, and the run is still a 500", async () => {
    const noInbox = deps(failing, { env: { CRON_SECRET: ENV.CRON_SECRET } });
    const r1 = await handleLeadPurgeCron(AUTH, noInbox.d);
    expect(r1.status).toBe(500);
    expect(await r1.json()).toMatchObject({ alerted: false });
    expect(noInbox.sent).toEqual([]);
    const noSender = deps(failing, { sender: () => null });
    expect(await (await handleLeadPurgeCron(AUTH, noSender.d)).json()).toMatchObject({ alerted: false });
  });

  it("a thrown run is a 500 with no detail", async () => {
    const thrown = await handleLeadPurgeCron(AUTH, deps(async () => { throw new Error("boom"); }).d);
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("the throttle sweep: a failure is a 500; unavailable is reported, and a 500 only once lead capture is live", async () => {
    const clean = async (): Promise<LeadPurgeOutcome> => ({ status: "no_store" });
    const failed = await handleLeadPurgeCron(AUTH, deps(clean, { sweep: async () => ({ status: "failed", error: "DbError" }) }).d);
    expect(failed.status).toBe(500);
    const off = await handleLeadPurgeCron(AUTH, deps(clean, { sweep: async () => ({ status: "unavailable" }) }).d);
    expect(off.status).toBe(200);
    expect(await off.json()).toEqual({ status: "no_store", throttleSweep: { status: "unavailable" } });
    const on = await handleLeadPurgeCron(AUTH, deps(clean, { sweep: async () => ({ status: "unavailable" }), captureLive: true }).d);
    expect(on.status).toBe(500);
  });

  it("purge.ts names no alert; the cron handler is the one caller (O3)", () => {
    const purge = readFileSync(join(process.cwd(), "src/app/_lib/leads/purge.ts"), "utf8");
    expect(purge).not.toMatch(/buildLeadPurgeAlert|ops_alert|OPS_ALERT_TO/);
    const handler = readFileSync(join(process.cwd(), "src/app/api/cron/leads-purge/handler.ts"), "utf8");
    expect(handler).toContain("buildLeadPurgeAlert(");
  });

  it("vercel.json schedules it once a day", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entry = vercel.crons.find((c) => c.path === "/api/cron/leads-purge");
    expect(entry?.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });
});
