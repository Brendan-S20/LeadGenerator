import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const purgeApi = vi.hoisted(() => ({
  invalidateByTag: vi.fn().mockResolvedValue(undefined),
  dangerouslyDeleteByTag: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@vercel/functions", () => purgeApi);
const deleteByTag = purgeApi.dangerouslyDeleteByTag;

import { unpublishTenant } from "@/app/_lib/publish/publish";
import { publishStore } from "@/app/_lib/publish/store";

/** #283: the CDN's copy of a tenant page is dropped the moment the tenant leaves live. */

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "tenant-cache-"));
  process.env.DATA_DIR = dir;
  vi.stubEnv("VERCEL_ENV", "production");
  deleteByTag.mockClear();
  purgeApi.invalidateByTag.mockClear();
});
afterEach(() => {
  // A purge deletes the copy; a stale mark would serve the old page once more.
  expect(purgeApi.invalidateByTag).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
  delete process.env.DATA_DIR;
  rmSync(dir, { recursive: true, force: true });
});

describe("unpublish deletes the edge copy (#283)", () => {
  it.each(["paused", "canceled", "offboarding", "operator_hold", "owner_takedown_request"] as const)("%s purges the tenant's tag", async (cause) => {
    const store = publishStore();
    await store.setState("alpha-roofing", { status: "live", publishedAt: "2026-11-22T00:00:00.000Z" });
    expect(await unpublishTenant("alpha-roofing", cause, "ops:op1")).toMatch(/unpublished|recorded|not_live/);
    expect(deleteByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
  });

  it("a purge that fails does not fail the unpublish", async () => {
    deleteByTag.mockRejectedValueOnce(new Error("cdn down"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    const store = publishStore();
    await store.setState("alpha-roofing", { status: "live", publishedAt: "2026-11-22T00:00:00.000Z" });
    expect(await unpublishTenant("alpha-roofing", "paused", "ops:op1")).toBe("unpublished");
  });
});

describe("a promote (a #257 photo swap, a withdrawal, a regenerate) deletes the edge copy (#283)", () => {
  it("promoteServedSite purges the tenant's tag after it writes", async () => {
    const { promoteServedSite } = await import("@/app/_lib/sites/store");
    await promoteServedSite("alpha-roofing", { replaces: null, site: {} } as never).catch(() => undefined);
    // Whatever the promote's own outcome, a tenant's cached page is dropped, never left to age.
    expect(deleteByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
  });
});

describe("a custom-domain removal deletes the edge copy (#283)", () => {
  it("removeTenantDomain, on its default purge, deletes the tenant's tag once the row is gone", async () => {
    const { fakeDb } = await import("@/lib/providers/db/fake");
    const { fakeDomainProvider } = await import("@/lib/providers/domains");
    const { ensureTenant } = await import("@/app/_lib/testing/store-backend");
    const { connectOwnerDomain, removeTenantDomain } = await import("@/app/_lib/domains/owner");
    const db = fakeDb();
    await ensureTenant("alpha-roofing", db);
    const deps = {
      table: db.tenantDomains,
      provider: fakeDomainProvider(),
      now: () => new Date("2026-11-22T00:00:00.000Z"),
      env: { CONTROL_DOMAIN: "customerready.app", TENANT_ROOT_DOMAIN: "customerready.app" },
      publishState: async () => ({ status: "live" as const, publishedAt: "2026-11-01T00:00:00.000Z" }),
    };
    expect(await connectOwnerDomain("alpha-roofing", "acct", { state: "active", live: true }, "alpha.com", deps)).toEqual({ ok: true });
    deleteByTag.mockClear();
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", deps)).toEqual({ ok: true });
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
    expect(deleteByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
  });
});
