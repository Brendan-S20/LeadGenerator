import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { handleLeadNotifyCron } from "./handler";
import type { LeadRetryOutcome } from "@/app/_lib/leads/delivery";

/**
 * `GET /api/cron/leads-notify`, every 15 minutes (compliance ll4, switch-on
 * item 1): retries an undelivered `lead_received` up to three times. Behind
 * CRON_SECRET; counts only; a failed attempt is a 500 so the cron log marks it.
 */

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const run = (o: LeadRetryOutcome) => async () => o;

describe("leads notify cron", () => {
  it("refuses without the bearer secret, before running anything", async () => {
    let ran = 0;
    const counting = async (): Promise<LeadRetryOutcome> => { ran += 1; return { status: "no_store" }; };
    expect((await handleLeadNotifyCron(null, { env: ENV, run: counting })).status).toBe(404);
    expect((await handleLeadNotifyCron(AUTH, { env: {}, run: counting })).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("answers counts only; a failed attempt is a 500", async () => {
    const ok = await handleLeadNotifyCron(AUTH, { env: ENV, run: run({ status: "ran", attempted: 2, sent: 2, failed: 0 }) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "ran", attempted: 2, sent: 2, failed: 0 });
    expect((await handleLeadNotifyCron(AUTH, { env: ENV, run: run({ status: "no_store" }) })).status).toBe(200);
    expect((await handleLeadNotifyCron(AUTH, { env: ENV, run: run({ status: "ran", attempted: 1, sent: 0, failed: 1 }) })).status).toBe(500);
    const thrown = await handleLeadNotifyCron(AUTH, { env: ENV, run: async () => { throw new Error("x"); } });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("vercel.json schedules it every 15 minutes", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(vercel.crons.find((c) => c.path === "/api/cron/leads-notify")?.schedule).toBe("*/15 * * * *");
  });
});
