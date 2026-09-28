import { existsSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { PurgeReport } from "@/app/_lib/sites/purge";
import { PreviewPurgeUnavailableError, reportOf } from "@/app/_lib/sites/purge";
import { makeFilesFixture, writeProspect, type FilesFixture } from "@/app/_lib/sites/purge-guard.suite";
import { defaultPurgeRouteDeps, handlePurgeCron, type PurgeRouteDeps } from "./handler";

// /api/cron/purge: INV-10's check, dry run only, counts only, bearer first.

const SECRET = "s3cret-for-tests";
const AUTH = `Bearer ${SECRET}`;

function deps(run: () => Promise<PurgeReport>, env: Record<string, string | undefined> = { CRON_SECRET: SECRET }): PurgeRouteDeps {
  return { env, run };
}

describe("handlePurgeCron", () => {
  it("refuses with the shared 404 before running anything when the secret is missing, unset or wrong", async () => {
    let ran = 0;
    const run = async () => {
      ran += 1;
      return reportOf(false, []);
    };
    expect((await handlePurgeCron(null, deps(run))).status).toBe(404);
    expect((await handlePurgeCron("Bearer wrong", deps(run))).status).toBe(404);
    expect((await handlePurgeCron(AUTH, deps(run, {}))).status).toBe(404);
    expect(ran).toBe(0);
  });

  it("answers counts and a status word, never a slug", async () => {
    const report = reportOf(false, [
      { slug: "secret-slug-a", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: "would_purge", reasons: [] },
      { slug: "secret-slug-b", purgeAfter: "2026-01-01T00:00:00.000Z", outcome: "skipped", reasons: ["claim"] },
    ]);
    const res = await handlePurgeCron(AUTH, deps(async () => report));
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(JSON.parse(text)).toEqual({ status: "dry_run", wouldPurge: 1, skipped: 1, failed: 0 });
    expect(text).not.toContain("secret-slug");
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });

  it("refuses to present an execute report as a check", async () => {
    const res = await handlePurgeCron(AUTH, deps(async () => reportOf(true, [])));
    expect(res.status).toBe(500);
  });

  it("answers 503 unavailable while the db provider lacks previewPurge", async () => {
    const res = await handlePurgeCron(
      AUTH,
      deps(async () => {
        throw new PreviewPurgeUnavailableError();
      }),
    );
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ status: "unavailable" });
  });
});

// Files mode only: the fixture is prospect directories. Postgres mode's
// default deps reach the real provider, which the pg suites cover.
describe.skipIf(process.env.DATA_BACKEND === "postgres")("the route's default dependencies", () => {
  let fx: FilesFixture;
  const saved: Record<string, string | undefined> = {};
  const KEYS = ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PURGES_DIR", "CRON_SECRET"];

  beforeEach(() => {
    fx = makeFilesFixture();
    for (const k of KEYS) saved[k] = process.env[k];
    process.env.NORTHLIGHT_PROSPECTS_DIR = fx.roots.prospectsRoot;
    process.env.NORTHLIGHT_SITES_DIR = fx.roots.sitesRoot;
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = fx.roots.subscriptionsRoot;
    process.env.NORTHLIGHT_PURGES_DIR = fx.roots.purgesRoot;
    process.env.CRON_SECRET = SECRET;
  });
  afterEach(() => {
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    fx.cleanup();
  });

  it("run a dry run: a long-expired preview is counted and left in place", async () => {
    // Real clock: ten years old is past any window.
    writeProspect(fx, "long-expired", 3650);
    const res = await handlePurgeCron(AUTH, defaultPurgeRouteDeps());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "dry_run", wouldPurge: 1, skipped: 0, failed: 0 });
    expect(existsSync(join(fx.roots.prospectsRoot, "long-expired"))).toBe(true);
    expect(existsSync(fx.roots.purgesRoot)).toBe(false);
  });
});
