import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { handleGbpDriftCron, type GbpDriftRouteDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;

function deps(patch: Partial<GbpDriftRouteDeps> = {}): GbpDriftRouteDeps & { built: number } {
  const d = {
    env: ENV,
    backend: () => "postgres" as const,
    flagOn: () => GBP_ENABLED,
    log: () => {},
    built: 0,
    ...patch,
    build: () => {
      d.built++;
      return patch.build ? patch.build() : null;
    },
  };
  return d;
}

describe("GET /api/cron/gbp-drift (issue #64, 64-B)", () => {
  it("refuses without the bearer secret, or with no secret set, with the shared 404", async () => {
    expect((await handleGbpDriftCron(null, deps())).status).toBe(404);
    expect((await handleGbpDriftCron("Bearer wrong", deps())).status).toBe(404);
    expect((await handleGbpDriftCron(AUTH, deps({ env: {} }))).status).toBe(404);
  });

  it("while GBP_ENABLED is false: 200 disabled, and nothing is built", async () => {
    expect(GBP_ENABLED).toBe(false);
    const d = deps();
    const res = await handleGbpDriftCron(AUTH, d);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "disabled" });
    expect(d.built).toBe(0);
  });

  it("files mode does nothing; no deps is a 200 status word", async () => {
    const files = await handleGbpDriftCron(AUTH, deps({ flagOn: () => true, backend: () => "files" as const }));
    expect(await files.json()).toEqual({ status: "files_backend" });
    const none = await handleGbpDriftCron(AUTH, deps({ flagOn: () => true }));
    expect(await none.json()).toEqual({ status: "no_deps" });
  });

  it("is scheduled in vercel.json", () => {
    const { crons } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
    expect(crons.map((c) => c.path)).toContain("/api/cron/gbp-drift");
  });
});
