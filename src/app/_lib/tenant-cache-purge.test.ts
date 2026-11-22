import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invalidateByTag = vi.hoisted(() => vi.fn().mockResolvedValue(undefined));
vi.mock("@vercel/functions", () => ({ invalidateByTag }));

import { unpublishTenant } from "@/app/_lib/publish/publish";
import { publishStore } from "@/app/_lib/publish/store";

/** #283: the CDN's copy of a tenant page is dropped the moment the tenant leaves live. */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tenant-cache-"));
  process.env.DATA_DIR = dir;
  vi.stubEnv("VERCEL_ENV", "production");
  invalidateByTag.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  delete process.env.DATA_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("unpublish revalidates the edge copy (#283)", () => {
  it.each(["paused", "canceled", "offboarding", "operator_hold", "owner_takedown_request"] as const)("%s purges the tenant's tag", async (cause) => {
    const store = publishStore();
    await store.setState("alpha-roofing", { status: "live", publishedAt: "2026-11-22T00:00:00.000Z" });
    expect(await unpublishTenant("alpha-roofing", cause, "ops:op1")).toMatch(/unpublished|recorded|not_live/);
    expect(invalidateByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
  });

  it("a purge that fails does not fail the unpublish", async () => {
    invalidateByTag.mockRejectedValueOnce(new Error("cdn down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const store = publishStore();
    await store.setState("alpha-roofing", { status: "live", publishedAt: "2026-11-22T00:00:00.000Z" });
    expect(await unpublishTenant("alpha-roofing", "paused", "ops:op1")).toBe("unpublished");
  });
});

describe("a promote (a #257 photo swap, a withdrawal, a regenerate) revalidates the edge copy (#283)", () => {
  it("promoteServedSite purges the tenant's tag after it writes", async () => {
    const { promoteServedSite } = await import("@/app/_lib/sites/store");
    await promoteServedSite("alpha-roofing", { replaces: null, site: {} } as never).catch(() => undefined);
    // Whatever the promote's own outcome, a tenant's cached page is dropped, never left to age.
    expect(invalidateByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
  });
});
