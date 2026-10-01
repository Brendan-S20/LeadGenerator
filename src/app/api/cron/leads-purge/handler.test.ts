import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleLeadPurgeCron } from "./handler";
import type { LeadPurgeOutcome } from "@/app/_lib/leads/purge";

/**
 * `GET /api/cron/leads-purge`, ADR-0028 decision 5: the daily retention purge
 * behind CRON_SECRET. Counts and a status word only; a failed run is a 500 so
 * the cron log marks it (E5's pattern).
 */

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const run = (outcome: LeadPurgeOutcome) => async () => outcome;

describe("leads purge cron", () => {
  it("refuses without the bearer secret, or with CRON_SECRET unset, before running anything", async () => {
    let ran = 0;
    const counting = async (): Promise<LeadPurgeOutcome> => { ran += 1; return { status: "no_store" }; };
    expect((await handleLeadPurgeCron(null, { env: ENV, run: counting })).status).toBe(404);
    expect((await handleLeadPurgeCron("Bearer wrong", { env: ENV, run: counting })).status).toBe(404);
    expect((await handleLeadPurgeCron(AUTH, { env: {}, run: counting })).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("a clean run and a no-store run are 200 with counts only", async () => {
    const ok = await handleLeadPurgeCron(AUTH, { env: ENV, run: run({ status: "purged", deleted: 3, shortened: 1, pastPurge: 0 }) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "purged", deleted: 3, shortened: 1, pastPurge: 0 });
    const none = await handleLeadPurgeCron(AUTH, { env: ENV, run: run({ status: "no_store" }) });
    expect(none.status).toBe(200);
  });

  it("a failed run, or rows left past purge_after, is a 500", async () => {
    expect((await handleLeadPurgeCron(AUTH, { env: ENV, run: run({ status: "failed", error: "DbError", alerted: false }) })).status).toBe(500);
    expect((await handleLeadPurgeCron(AUTH, { env: ENV, run: run({ status: "rows_past_purge", deleted: 0, shortened: 0, pastPurge: 2, alerted: false }) })).status).toBe(500);
    const thrown = await handleLeadPurgeCron(AUTH, { env: ENV, run: async () => { throw new Error("boom"); } });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("vercel.json schedules it once a day", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    const entry = vercel.crons.find((c) => c.path === "/api/cron/leads-purge");
    expect(entry?.schedule).toMatch(/^\d{1,2} \d{1,2} \* \* \*$/);
  });
});
