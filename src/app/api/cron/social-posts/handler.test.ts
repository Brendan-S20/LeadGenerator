import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { handleSocialPostsCron } from "./handler";

/** Issue #180: the publishing job's cron route, its secret and its answers. */

const ENV = { CRON_SECRET: "s".repeat(32) };
const AUTH = `Bearer ${"s".repeat(32)}`;

describe("GET /api/cron/social-posts", () => {
  it("refuses without the secret, with the shared 404, and runs nothing", async () => {
    let ran = 0;
    const res = await handleSocialPostsCron(null, { env: ENV, run: async () => (ran++, { status: "disabled" }) });
    expect(res.status).toBe(404);
    expect(ran).toBe(0);
    expect((await handleSocialPostsCron(AUTH, { env: {}, run: async () => (ran++, { status: "disabled" }) })).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("answers the outcome: disabled is 200, a failed post or no store is 500, a throw is failed", async () => {
    expect(await (await handleSocialPostsCron(AUTH, { env: ENV, run: async () => ({ status: "disabled" }) })).json()).toEqual({ status: "disabled" });
    const ran = await handleSocialPostsCron(AUTH, { env: ENV, run: async () => ({ status: "ran", published: 2, retrying: 0, failed: 1, skipped: 0 }) });
    expect(ran.status).toBe(500);
    expect((await handleSocialPostsCron(AUTH, { env: ENV, run: async () => ({ status: "not_configured" }) })).status).toBe(500);
    const thrown = await handleSocialPostsCron(AUTH, { env: ENV, run: async () => { throw new Error("x"); } });
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("is not scheduled yet: vercel.json gains it only in the commit that turns SOCIAL_POSTING_LIVE on", () => {
    const crons = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")).crons as { path: string }[];
    expect(crons.map((c) => c.path)).not.toContain("/api/cron/social-posts");
  });
});
