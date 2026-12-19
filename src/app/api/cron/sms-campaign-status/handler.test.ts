import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memorySms } from "@/lib/providers/db/sms";
import { fakeSmsRegistration } from "@/lib/providers/telephony";
import { defaultSmsCampaignStatusRouteDeps, handleSmsCampaignStatusCron, type SmsCampaignStatusRouteDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

function deps(patch: Partial<SmsCampaignStatusRouteDeps> = {}): SmsCampaignStatusRouteDeps {
  return {
    env: ENV,
    live: true,
    backend: () => "postgres",
    run: () => {
      throw new Error("not built");
    },
    log: () => {},
    ...patch,
  };
}

describe("GET /api/cron/sms-campaign-status (issue #12)", () => {
  it("refuses an unsigned call with 404", async () => {
    expect((await handleSmsCampaignStatusCron(null, deps())).status).toBe(404);
  });

  it("is off today: the default deps answer disabled and build nothing (nothing is read or sent)", async () => {
    expect(defaultSmsCampaignStatusRouteDeps().live).toBe(false);
    const res = await handleSmsCampaignStatusCron(AUTH, deps({ live: false }));
    expect(await res.json()).toEqual({ status: "disabled" });
  });

  it("answers files_backend without building anything", async () => {
    expect(await (await handleSmsCampaignStatusCron(AUTH, deps({ backend: () => "files" }))).json()).toEqual({ status: "files_backend" });
  });

  it("records an approval and answers 200, and a rejection answers 500 for ops", async () => {
    const sms = memorySms();
    const provider = fakeSmsRegistration();
    await sms.createAccount("kent", { subaccountSid: `AC${"1".repeat(32)}`, at: new Date("2026-12-01T00:00:00Z") });
    await sms.setRegistration("kent", { status: "campaign_pending", at: new Date("2026-12-01T00:00:00Z") });
    await sms.logStep("kent", { step: "campaign_submitted", target: `QE${"2".repeat(32)}`, at: new Date("2026-12-01T00:00:00Z") });
    const run = () => ({ sms, provider, live: true });
    provider.campaign = { status: "approved" };
    expect(await (await handleSmsCampaignStatusCron(AUTH, deps({ run }))).json()).toEqual({ status: "ran", approved: 1, pending: 0, rejected: 0, failed: 0 });
    expect((await sms.account("kent"))?.registrationStatus).toBe("approved");

    await sms.setRegistration("kent", { status: "campaign_pending", at: new Date("2026-12-02T00:00:00Z") });
    provider.campaign = { status: "rejected", reason: "No opt-in" };
    const res = await handleSmsCampaignStatusCron(AUTH, deps({ run }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ status: "ran", rejected: 1 });
  });

  it("is scheduled daily and reports failures to ops", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
    expect(config.crons.map((c) => c.path)).toContain("/api/cron/sms-campaign-status");
    expect(readFileSync(join(process.cwd(), "src/app/api/cron/sms-campaign-status/route.ts"), "utf8")).toContain('withCronAlert("/api/cron/sms-campaign-status"');
  });
});
