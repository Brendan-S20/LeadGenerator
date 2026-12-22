import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { DbError } from "@/lib/providers/db/errors";
import { DUE_SLUGS_OP } from "@/app/_lib/call-tracking/release-due-postgres";
import { defaultCallNumberReleaseRouteDeps, handleCallNumberReleaseCron, isMissingTable, type CallNumberReleaseRouteDeps } from "./handler";

const ENV = { CRON_SECRET: "c".repeat(32), TWILIO_ACCOUNT_SID: `AC${"a".repeat(32)}` };
const AUTH = `Bearer ${ENV.CRON_SECRET}`;
const NOW = new Date("2026-12-20T12:00:00Z");
const ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();

function deps(patch: Partial<CallNumberReleaseRouteDeps> = {}): CallNumberReleaseRouteDeps {
  return {
    env: ENV,
    live: false,
    backend: () => "postgres",
    slugs: async () => ["gone", "recent", "back"],
    subscription: async (s) =>
      ({ gone: { state: "canceled", canceledAt: ago(40) }, recent: { state: "canceled", canceledAt: ago(3) }, back: { state: "active", canceledAt: null } })[s] as never,
    release: async () => {
      throw new Error("must not release while off");
    },
    graceDays: 30,
    now: () => NOW,
    log: () => {},
    ...patch,
  };
}

describe("GET /api/cron/call-number-release (issue #11)", () => {
  it("is off in the shipped deps", () => {
    expect(defaultCallNumberReleaseRouteDeps().live).toBe(false);
  });

  it("is scheduled once a day, in its own minute", () => {
    const { crons } = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(crons.filter((c) => c.path === "/api/cron/call-number-release")).toEqual([{ path: "/api/cron/call-number-release", schedule: "55 5 * * *" }]);
    expect(crons.filter((c) => c.schedule === "55 5 * * *")).toHaveLength(1);
  });

  it("refuses an unsigned or wrong-secret call with 404 and reads nothing", async () => {
    const slugs = vi.fn(async () => []);
    expect((await handleCallNumberReleaseCron(null, deps({ slugs }))).status).toBe(404);
    expect((await handleCallNumberReleaseCron("Bearer nope", deps({ slugs }))).status).toBe(404);
    expect(slugs).not.toHaveBeenCalled();
  });

  it("does nothing in files mode or without a main account", async () => {
    expect(await (await handleCallNumberReleaseCron(AUTH, deps({ backend: () => "files" }))).json()).toEqual({ status: "files_backend" });
    expect(await (await handleCallNumberReleaseCron(AUTH, deps({ env: { CRON_SECRET: ENV.CRON_SECRET } }))).json()).toEqual({ status: "no_main_account" });
    expect(await (await handleCallNumberReleaseCron(AUTH, deps({ slugs: async () => null }))).json()).toEqual({ status: "no_store" });
  });

  it("while off, counts what is due, releases nothing, and names no one", async () => {
    const res = await handleCallNumberReleaseCron(AUTH, deps());
    expect(res.status).toBe(200);
    const text = JSON.stringify(await res.json());
    expect(JSON.parse(text)).toEqual({ status: "ran", live: false, candidates: 3, due: 1, released: 0, failed: 0 });
    expect(text).not.toContain("gone");
  });

  it("a subscription that cannot be read is a 500 with the rest still counted", async () => {
    const res = await handleCallNumberReleaseCron(AUTH, deps({ subscription: async (s) => { if (s === "gone") throw new Error("x"); return { state: "active", canceledAt: null } as never; } }));
    expect(res.status).toBe(500);
    expect(await res.json()).toMatchObject({ candidates: 3, due: 0, failed: 1 });
  });

  it("a missing table 0049 is 200 no_table; any other database error is 500", async () => {
    for (const code of ["PGRST205", "42P01"]) {
      const err = new DbError("invalid_request", DUE_SLUGS_OP, { code });
      expect(isMissingTable(err)).toBe(true);
      expect(await (await handleCallNumberReleaseCron(AUTH, deps({ slugs: async () => { throw err; } }))).json()).toEqual({ status: "no_table" });
    }
    const other = new DbError("upstream", DUE_SLUGS_OP, { code: "XX000" });
    expect(isMissingTable(other)).toBe(false);
    const res = await handleCallNumberReleaseCron(AUTH, deps({ slugs: async () => { throw other; } }));
    expect(res.status).toBe(500);
    // A missing table elsewhere is not excused.
    expect(isMissingTable(new DbError("invalid_request", "tenants.getBySlug", { code: "PGRST205" }))).toBe(false);
  });

  it("when live (tests only), it releases through the real sweep and fails a held client with 500", async () => {
    const release = vi.fn(async () => ({ released: ["gone"], failed: [] as string[] }));
    const ok = await handleCallNumberReleaseCron(AUTH, deps({ live: true, release }));
    expect(await ok.json()).toEqual({ status: "ran", live: true, candidates: 3, released: 1, failed: 0 });
    expect(release).toHaveBeenCalledWith(["gone", "recent", "back"], ENV.TWILIO_ACCOUNT_SID);
    const bad = await handleCallNumberReleaseCron(AUTH, deps({ live: true, release: async () => ({ released: [], failed: ["gone"] }) }));
    expect(bad.status).toBe(500);
  });
});
