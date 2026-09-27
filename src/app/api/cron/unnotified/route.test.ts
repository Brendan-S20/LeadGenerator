import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * `GET /api/cron/unnotified` over HTTP (B3; INV-8 amendment 2026-09-27c, O4 and
 * O5). The bearer secret is its only gate and fails closed; the middleware
 * never rewrites `/api/`; `vercel.json` schedules it at least every 6 hours.
 * Files mode, rooted at a temp directory. These are gate tests and do not get
 * skipped.
 */

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});

import { GET } from "./route";
import { config as middlewareConfig } from "@/middleware";

const SECRET = "c".repeat(40);
const KEYS = ["CRON_SECRET", "OPS_ALERT_TO", "NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR"] as const;
const saved: Record<string, string | undefined> = {};
let dir: string;

function get(authorization?: string): NextRequest {
  return new NextRequest("http://localhost/api/cron/unnotified", {
    method: "GET",
    headers: { host: "app.customerready.app", ...(authorization === undefined ? {} : { authorization }) },
  });
}

beforeEach(() => {
  for (const k of KEYS) saved[k] = process.env[k];
  dir = mkdtempSync(join(tmpdir(), "northlight-cron-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.CRON_SECRET = SECRET;
  process.env.OPS_ALERT_TO = "alerts@thenorth.example";
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

describe("the bearer gate, first, failing closed", () => {
  it("no header, a wrong secret, or another scheme is the plain 404 with no body detail", async () => {
    for (const header of [undefined, "Bearer wrong", `bearer ${SECRET}`, `Basic ${SECRET}`, SECRET]) {
      const res = await GET(get(header));
      expect(res.status, String(header)).toBe(404);
      expect(await res.text()).not.toMatch(/status|count/);
    }
  });

  it("CRON_SECRET unset or blank refuses every call, even one that sends an empty bearer", async () => {
    for (const value of [undefined, "", "  "]) {
      if (value === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = value;
      for (const header of ["Bearer ", "Bearer undefined", `Bearer ${SECRET}`]) {
        expect((await GET(get(header))).status).toBe(404);
      }
    }
  });

  it("a refused call reads nothing: a store that would fail the check is never reached", async () => {
    // A prospects root that is a file makes the check fail (500) if it runs.
    const file = join(dir, "not-a-dir");
    writeFileSync(file, "x");
    process.env.NORTHLIGHT_PROSPECTS_DIR = file;
    expect((await GET(get("Bearer wrong"))).status).toBe(404);
    expect((await GET(get(`Bearer ${SECRET}`))).status).toBe(500);
  });

  it("the right secret runs the check: nothing late is a 200 with the status word only", async () => {
    const res = await GET(get(`Bearer ${SECRET}`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "none_late" });
    expect(res.headers.get("cache-control")).toContain("no-store");
  });
});

describe("the route is reached as itself, on a schedule of at least every 6 hours", () => {
  it("the middleware matcher never runs on /api/cron (no host rewrite, no tenant gate)", () => {
    const [pattern] = middlewareConfig.matcher;
    const matcher = new RegExp(`^${pattern}$`);
    expect(matcher.test("/api/cron/unnotified")).toBe(false);
    // The matcher is not vacuous: an ops page and a tenant page do go through it.
    expect(matcher.test("/ops")).toBe(true);
    expect(matcher.test("/")).toBe(true);
  });

  it("vercel.json schedules this path every 6 hours (O4)", () => {
    const vercel = JSON.parse(readFileSync(join(process.cwd(), "vercel.json"), "utf8")) as { crons: { path: string; schedule: string }[] };
    expect(vercel.crons).toEqual([{ path: "/api/cron/unnotified", schedule: "0 */6 * * *" }]);
  });
});
