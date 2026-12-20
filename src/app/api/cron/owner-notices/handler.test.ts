import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { DrainResult } from "@/app/_lib/owner-notices/drain";
import { memoryOutboxStore } from "@/app/_lib/owner-notices/outbox";
import { handleOwnerNoticesCron, type OwnerNoticesRouteDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32) };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const ran = (over: Partial<DrainResult> = {}): DrainResult => ({ status: "ran", sent: 0, held: 0, failed: 0, gaveUp: 0, overdue: 0, ...over });
const deps = (over: Partial<OwnerNoticesRouteDeps> = {}): OwnerNoticesRouteDeps => ({
  env: ENV,
  backend: () => "postgres",
  store: () => memoryOutboxStore(),
  drain: async () => ran(),
  log: () => {},
  ...over,
});

describe("owner notices cron", () => {
  it("refuses with the shared 404 without the secret, before touching anything", async () => {
    let touched = 0;
    const d = deps({ store: () => { touched++; return null; } });
    expect((await handleOwnerNoticesCron(null, d)).status).toBe(404);
    expect((await handleOwnerNoticesCron("Bearer nope", d)).status).toBe(404);
    expect((await handleOwnerNoticesCron(AUTH, { ...d, env: {} })).status).toBe(404);
    expect(touched).toBe(0);
  });

  it("files mode and a missing outbox are 200s that do nothing", async () => {
    let drained = 0;
    const drain = async () => { drained++; return ran(); };
    expect(await (await handleOwnerNoticesCron(AUTH, deps({ backend: () => "files", drain }))).json()).toEqual({ status: "files_backend" });
    expect(await (await handleOwnerNoticesCron(AUTH, deps({ store: () => null, drain }))).json()).toEqual({ status: "no_outbox" });
    expect(drained).toBe(0);
  });

  it("answers counts only; a failed or overdue notice, or a thrown run, is a 500", async () => {
    expect((await handleOwnerNoticesCron(AUTH, deps({ drain: async () => ran({ held: 2 }) }))).status).toBe(200);
    expect((await handleOwnerNoticesCron(AUTH, deps({ drain: async () => ran({ failed: 1 }) }))).status).toBe(500);
    expect((await handleOwnerNoticesCron(AUTH, deps({ drain: async () => ran({ overdue: 1 }) }))).status).toBe(500);
    const thrown = await handleOwnerNoticesCron(AUTH, deps({ drain: async () => { throw new Error("x"); } }));
    expect(thrown.status).toBe(500);
    expect(await thrown.json()).toEqual({ status: "failed" });
  });

  it("is scheduled hourly at minute 7 in vercel.json, and the route wraps the handler in the cron alert", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(vercel.crons.filter((c) => c.path === "/api/cron/owner-notices")).toEqual([{ path: "/api/cron/owner-notices", schedule: "7 * * * *" }]);
    const route = readFileSync(join(process.cwd(), "src/app/api/cron/owner-notices/route.ts"), "utf8");
    expect(route).toContain("withCronAlert");
  });
});
