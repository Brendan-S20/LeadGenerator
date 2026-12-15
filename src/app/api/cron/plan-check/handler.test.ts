import { describe, expect, it } from "vitest";
import { PLAN_CHECK_GRACE_MS } from "@/app/_lib/billing/plan-check";
import { defaultPlanCheckRouteDeps, handlePlanCheckCron, type PlanCheckRouteDeps } from "./handler";

const authorization = `Bearer ${"a".repeat(32)}`;
const NOW = new Date("2026-12-15T12:00:00Z");
const OLD = new Date(NOW.getTime() - PLAN_CHECK_GRACE_MS - 1000).toISOString();
const logs: string[] = [];

function deps(over: Partial<PlanCheckRouteDeps> & { subs?: object[]; rows?: object[]; fail?: boolean } = {}): PlanCheckRouteDeps {
  return {
    ...defaultPlanCheckRouteDeps(),
    env: { CRON_SECRET: "a".repeat(32) },
    live: true,
    backend: () => "postgres",
    log: (l) => logs.push(l),
    run: () => ({
      now: NOW,
      subscriptions: async () => (over.subs ?? [{ slug: "acme", state: "active", tier: "growth", processedEventKeys: [], updatedAt: OLD }]) as never,
      planChanges: async () => {
        if (over.fail) throw new Error("boom");
        return (over.rows ?? [{ at: "2026-12-01T00:00:00Z", tier: "growth" }]) as never;
      },
    }),
    ...over,
  };
}

describe("handlePlanCheckCron", () => {
  it("answers 404 without the cron secret", async () => {
    expect((await handlePlanCheckCron(null, deps())).status).toBe(404);
  });

  it("is switched off: disabled, and it reads nothing", async () => {
    const res = await handlePlanCheckCron(authorization, deps({ live: false, run: () => { throw new Error("must not run"); } }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "disabled" });
  });

  it("answers 200 ok when clean", async () => {
    const res = await handlePlanCheckCron(authorization, deps());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok", checked: 1 });
  });

  it("answers 500 with counts only, slug in the log only", async () => {
    logs.length = 0;
    const res = await handlePlanCheckCron(authorization, deps({ rows: [] }));
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(text).toContain('"no_row":1');
    expect(text).not.toContain("acme");
    expect(logs.join(" ")).toContain("acme");
  });

  it("answers 500 failed on a read error, never ok", async () => {
    const res = await handlePlanCheckCron(authorization, deps({ fail: true }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ status: "found", unreadable: 1 });
  });

  it("answers 500 failed when the subscriptions cannot be listed or the backend is files", async () => {
    const down = await handlePlanCheckCron(authorization, deps({ run: () => ({ now: NOW, subscriptions: async () => { throw new Error("x"); }, planChanges: async () => [] }) }));
    expect(down.status).toBe(500);
    expect(await down.json()).toEqual({ status: "failed" });
    const files = await handlePlanCheckCron(authorization, deps({ backend: () => "files" }));
    expect(files.status).toBe(500);
    expect(await files.json()).toEqual({ status: "failed" });
  });
});
