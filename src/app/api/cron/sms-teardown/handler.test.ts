import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { memoryCallTracking } from "@/lib/providers/db/call-tracking";
import { memorySms } from "@/lib/providers/db/sms";
import { defaultSmsTeardownRouteDeps, handleSmsTeardownCron, type SmsTeardownRouteDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

function deps(patch: Partial<SmsTeardownRouteDeps> = {}): SmsTeardownRouteDeps {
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

describe("GET /api/cron/sms-teardown (issue #12)", () => {
  it("refuses an unsigned call with 404", async () => {
    expect((await handleSmsTeardownCron(null, deps())).status).toBe(404);
  });

  it("is off today: the default deps answer disabled and build nothing", async () => {
    expect(defaultSmsTeardownRouteDeps().live).toBe(false);
    const res = await handleSmsTeardownCron(AUTH, deps({ live: false }));
    expect(await res.json()).toEqual({ status: "disabled" });
  });

  it("closes a client canceled past the grace period, and skips an active one", async () => {
    const sms = memorySms();
    const at = new Date("2026-10-01T00:00:00Z");
    await sms.createAccount("gone", { subaccountSid: `AC${"1".repeat(32)}`, at });
    await sms.createAccount("kept", { subaccountSid: `AC${"2".repeat(32)}`, at });
    const closedSids: string[] = [];
    const accounts = {
      createSubaccount: async () => ({ accountSid: "unused" }),
      closeSubaccount: async ({ accountSid }: { accountSid: string }) => void closedSids.push(accountSid),
      releaseNumber: async () => {},
      deactivateCampaign: async () => {},
    };
    const res = await handleSmsTeardownCron(
      AUTH,
      deps({
        run: () => ({
          sms,
          calls: memoryCallTracking(),
          accounts: accounts as never,
          live: true,
          now: () => new Date("2026-12-01T00:00:00Z"),
          subscription: async (slug) => (slug === "gone" ? { state: "canceled", canceledAt: "2026-10-15T00:00:00Z" } : { state: "active", canceledAt: null }) as never,
          campaignOf: async () => null,
          graceDays: 30,
        }),
      }),
    );
    expect(await res.json()).toEqual({ status: "ran", closed: 1, held: 0, failed: 0 });
    expect(await sms.openAccountSlugs()).toEqual(["kept"]);
  });

  it("is scheduled daily and reports failures to ops", () => {
    const config = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
    expect(config.crons.map((c) => c.path)).toContain("/api/cron/sms-teardown");
    expect(readFileSync(join(process.cwd(), "src/app/api/cron/sms-teardown/route.ts"), "utf8")).toContain('withCronAlert("/api/cron/sms-teardown"');
  });
});
