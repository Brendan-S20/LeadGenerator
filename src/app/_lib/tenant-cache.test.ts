import { afterEach, describe, expect, it, vi } from "vitest";

const purgeApi = vi.hoisted(() => ({
  invalidateByTag: vi.fn().mockResolvedValue(undefined),
  dangerouslyDeleteByTag: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@vercel/functions", () => purgeApi);
import {
  CACHE_TAG_HEADER,
  PUBLISHED_PAGE_CACHE_CONTROL,
  purgeTenantCache,
  tenantCacheHeaders,
  tenantCacheTag,
} from "./tenant-cache";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("tenant edge cache headers (#283)", () => {
  it("a public, shared-cache-only policy with a stale window, tagged per tenant", () => {
    const h = tenantCacheHeaders("alpha-roofing");
    expect(h["cache-control"]).toBe(PUBLISHED_PAGE_CACHE_CONTROL);
    expect(h["cache-control"]).toMatch(/^public, max-age=0, s-maxage=\d+, stale-while-revalidate=\d+$/);
    expect(h[CACHE_TAG_HEADER]).toBe("tenant:alpha-roofing");
    expect(tenantCacheTag("a")).not.toBe(tenantCacheTag("b"));
  });
});

describe("purgeTenantCache (#283)", () => {
  it("purges the tenant's tag and says so", async () => {
    const purge = vi.fn().mockResolvedValue(undefined);
    expect(await purgeTenantCache("alpha-roofing", purge)).toBe(true);
    expect(purge).toHaveBeenCalledWith("tenant:alpha-roofing");
  });

  it("never throws: a failed purge is false and logged, so an unpublish is never blocked by the CDN", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(await purgeTenantCache("alpha-roofing", vi.fn().mockRejectedValue(new Error("boom")))).toBe(false);
    expect(log).toHaveBeenCalled();
  });

  it("by default DELETES the tag at once (dangerouslyDeleteByTag, deadline 0), never a stale mark", async () => {
    vi.stubEnv("VERCEL_ENV", "production");
    purgeApi.invalidateByTag.mockClear();
    purgeApi.dangerouslyDeleteByTag.mockClear();
    expect(await purgeTenantCache("alpha-roofing")).toBe(true);
    // No options: the default revalidationDeadlineSeconds of 0 deletes immediately.
    expect(purgeApi.dangerouslyDeleteByTag).toHaveBeenCalledWith("tenant:alpha-roofing");
    expect(purgeApi.dangerouslyDeleteByTag.mock.calls[0]).toHaveLength(1);
    expect(purgeApi.invalidateByTag).not.toHaveBeenCalled();
  });

  it("is a no-op off Vercel, where there is no CDN", async () => {
    vi.stubEnv("VERCEL_ENV", "");
    expect(await purgeTenantCache("alpha-roofing")).toBe(false);
  });
});
