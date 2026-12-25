import { readFileSync } from "node:fs";
import { testFingerprint } from "@/app/_lib/gbp/testing";
import { join } from "node:path";
import { DbError } from "@/lib/providers/db/errors";
import { describe, expect, it } from "vitest";
import { GBP_ENABLED } from "@/app/_lib/gbp/flag";
import { buildGbpDriftDeps } from "@/app/_lib/gbp/drift-wiring";
import { memoryDriftItemStore, type DriftRunDeps } from "@/app/_lib/gbp/drift";
import { connectedManager, SLUG } from "@/app/_lib/gbp/testing";
import { defaultGbpDriftRouteDeps, handleGbpDriftCron, type GbpDriftRouteDeps } from "./handler";

const NOW = new Date("2026-12-11T07:47:00Z");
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

  it("the default route deps build with buildGbpDriftDeps, behind the flag, and the flag is off", () => {
    const d = defaultGbpDriftRouteDeps();
    expect(d.build).toBe(buildGbpDriftDeps);
    expect(d.flagOn()).toBe(false);
  });

  it("the default deps with the flag off never call the builder; with it on and nothing wired, no_deps", async () => {
    const real = defaultGbpDriftRouteDeps();
    let calls = 0;
    const counting = { ...real, env: ENV, build: () => (calls++, real.build()) };
    expect(await (await handleGbpDriftCron(AUTH, counting)).json()).toEqual({ status: "disabled" });
    expect(calls).toBe(0);
    // Flag on in a test, files backend in this environment: the builder is not reached; postgres with no store: null.
    const on = await handleGbpDriftCron(AUTH, { ...counting, flagOn: () => true, backend: () => "postgres" as const });
    expect(await on.json()).toEqual({ status: "no_deps" });
    expect(calls).toBe(1);
  });

  it("a missing gbp_drift_items table (a database without 0075) is one failed 500 run, not a per-tenant count or a quiet success", async () => {
    const { store, gbp } = await connectedManager({ now: NOW });
    const missing = new DbError("invalid_request", "gbp.drift.openFor", { code: "PGRST205", status: 404 });
    const items = { ...memoryDriftItemStore(), openFor: async () => { throw missing; } };
    const run: DriftRunDeps = {
      enabled: true,
      store,
      gbp,
      now: () => NOW,
      items,
      fingerprint: testFingerprint,
      connections: async () => store.connections(SLUG),
      tierOf: async () => "command",
      inputsOf: async () => ({ facts: { phone: "313-555-0142", hours: { mon: "8:00-17:00" }, serviceArea: [], services: [] }, confirmed: new Set(["hours"]) }),
    };
    const logs: string[] = [];
    const res = await handleGbpDriftCron(AUTH, deps({ flagOn: () => true, build: () => run, log: (l) => logs.push(l) }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "failed" });
    expect(logs).toEqual(["[cron] gbp drift run failed: DbError.invalid_request"]);
    expect(gbp.writes).toEqual([]);
  });

  it("a tenant left out of the run is a 500 whose body counts it and never names it", async () => {
    const { store, gbp } = await connectedManager({ now: NOW });
    const run: DriftRunDeps = {
      enabled: true,
      store,
      gbp,
      now: () => NOW,
      items: memoryDriftItemStore(),
      fingerprint: testFingerprint,
      connections: async (unread) => {
        unread?.(SLUG);
        return [];
      },
      tierOf: async () => "command",
      inputsOf: async () => null,
    };
    const res = await handleGbpDriftCron(AUTH, deps({ flagOn: () => true, build: () => run }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ status: "ran", checked: 0, opened: 0, unchanged: 0, skipped: 0, failed: 0, unread: 1 });
  });

  it("is scheduled in vercel.json", () => {
    const { crons } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string }[] };
    expect(crons.map((c) => c.path)).toContain("/api/cron/gbp-drift");
  });
});
