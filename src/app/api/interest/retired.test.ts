import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

/**
 * Issue #39: once START_FORM_LIVE is on, the home page waitlist is retired
 * and POST /api/interest answers 410 without reading, throttling or storing
 * anything. The committed constant is on (flag.test.ts); the vi.mock here
 * pins it so this file does not depend on that. The flag-off behavior is
 * route.test.ts, which pins it off.
 */

vi.mock("@/app/_lib/intake/flag", async (orig) => ({
  ...(await orig<typeof import("@/app/_lib/intake/flag")>()),
  START_FORM_LIVE: true,
  WAITLIST_HREF: "/start",
}));

const pinnedBackend = vi.hoisted(() => {
  const previous = process.env.DATA_BACKEND;
  process.env.DATA_BACKEND = "files";
  return previous;
});
afterAll(() => {
  if (pinnedBackend === undefined) delete process.env.DATA_BACKEND;
  else process.env.DATA_BACKEND = pinnedBackend;
});

let dir: string;
let throttleDir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "interest-retired-"));
  throttleDir = mkdtempSync(join(tmpdir(), "interest-retired-throttle-"));
  process.env.NORTHLIGHT_INTEREST_DIR = dir;
  process.env.NORTHLIGHT_THROTTLE_DIR = throttleDir;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  rmSync(throttleDir, { recursive: true, force: true });
  delete process.env.NORTHLIGHT_INTEREST_DIR;
  delete process.env.NORTHLIGHT_THROTTLE_DIR;
});

const post = (body: string, type = "application/x-www-form-urlencoded") =>
  new NextRequest(new URL("http://customerready.app/api/interest"), {
    method: "POST",
    headers: { "content-type": type, "x-forwarded-for": "203.0.113.50" },
    body,
  });

describe("POST /api/interest with the start form live", () => {
  it("answers 410 to a valid submission, points at /start, and stores nothing", async () => {
    const { POST } = await import("./route");
    const res = await POST(post(new URLSearchParams({ businessName: "Made Up Roofing", email: "owner@example.com", state: "MI" }).toString()));
    expect(res.status).toBe(410);
    expect(await res.json()).toEqual({ ok: false, error: "retired", use: "/start" });
    expect(readdirSync(dir)).toEqual([]);
    expect(readdirSync(throttleDir)).toEqual([]);
  });

  it("answers 410 before any other check: a malformed or oversized post gets the same answer", async () => {
    const { POST } = await import("./route");
    expect((await POST(post("x", "text/plain"))).status).toBe(410);
    expect((await POST(post("businessName=" + "a".repeat(100_000)))).status).toBe(410);
    expect(readdirSync(dir)).toEqual([]);
  });
});
