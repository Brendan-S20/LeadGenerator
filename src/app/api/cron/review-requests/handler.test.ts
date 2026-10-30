import { describe, expect, it, vi } from "vitest";
import { handleReviewRequestCron } from "./handler";

const ENV = { CRON_SECRET: "cron-secret-for-review-requests-0123456789" };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

describe("GET /api/cron/review-requests", () => {
  it("refuses without the bearer secret, and runs nothing", async () => {
    const run = vi.fn();
    for (const auth of [null, "Bearer wrong"]) {
      const res = await handleReviewRequestCron(auth, { env: ENV, run });
      expect(res.status).toBe(404);
    }
    expect((await handleReviewRequestCron(AUTH, { env: {}, run })).status).toBe(404);
    expect(run).not.toHaveBeenCalled();
  });

  it("answers counts only, 200 when clean or disabled, 500 on a failed send or a missing setting", async () => {
    const ok = await handleReviewRequestCron(AUTH, { env: ENV, run: async () => ({ status: "ran", sent: 3, suppressed: 1, failed: 0, skipped: 0 }) });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ status: "ran", sent: 3, suppressed: 1, failed: 0, skipped: 0 });
    expect((await handleReviewRequestCron(AUTH, { env: ENV, run: async () => ({ status: "disabled" }) })).status).toBe(200);
    expect((await handleReviewRequestCron(AUTH, { env: ENV, run: async () => ({ status: "ran", sent: 0, suppressed: 0, failed: 1, skipped: 0 }) })).status).toBe(500);
    expect((await handleReviewRequestCron(AUTH, { env: ENV, run: async () => ({ status: "not_configured", why: "sender" }) })).status).toBe(500);
    const thrown = await handleReviewRequestCron(AUTH, { env: ENV, run: async () => Promise.reject(new Error("db down")) });
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });
});
