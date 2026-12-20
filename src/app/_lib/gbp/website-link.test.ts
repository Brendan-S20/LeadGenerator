import { describe, expect, it } from "vitest";
import { tenantSiteUrl } from "@/app/_lib/directory/profile";
import type { TenantDomainRow } from "@/lib/providers/db/types";
import { profileWebsiteLink, type WebsiteLinkDeps } from "./website-link";

const SLUG = "woodward-plumbing";
const LIVE = { status: "live", publishedAt: "2026-12-01T00:00:00Z" } as const;
const row = (over: Partial<TenantDomainRow> = {}): TenantDomainRow => ({
  slug: SLUG, domain: "woodwardplumbing.com", status: "verified", records: [], lastCheckedAt: null, verifiedAt: "2026-12-02T00:00:00Z", createdAt: "2026-12-01T00:00:00Z", ssl: "issued", ...over,
});
const deps = (over: Partial<WebsiteLinkDeps> & { row?: TenantDomainRow | null | Error } = {}): WebsiteLinkDeps => {
  const { row: r = null, ...rest } = over;
  return {
    publishState: async () => LIVE,
    domain: { table: { getForTenant: async () => { if (r instanceof Error) throw r; return r; } } as never },
    resolve: async (d) => (d === "woodwardplumbing.com" ? SLUG : null),
    isPublic: async () => true,
    env: {},
    ...rest,
  };
};

describe("profileWebsiteLink (issue #64)", () => {
  it("sends the verified custom domain when it is live with SSL and served for this tenant", async () => {
    expect(await profileWebsiteLink(SLUG, deps({ row: row() }))).toBe("https://woodwardplumbing.com/");
  });

  it("sends the published CustomerReady address when there is no custom domain", async () => {
    expect(await profileWebsiteLink(SLUG, deps())).toBe("https://woodward-plumbing.customerready.app/");
    expect(await profileWebsiteLink(SLUG, deps({ env: { TENANT_ROOT_DOMAIN: "Example.test" } }))).toBe("https://woodward-plumbing.example.test/");
  });

  it("the published address is the one builder the live-URL check (#551) reads, and a blank root falls back to the default", async () => {
    expect(await profileWebsiteLink(SLUG, deps())).toBe(tenantSiteUrl(SLUG, "customerready.app"));
    expect(await profileWebsiteLink(SLUG, deps({ env: { TENANT_ROOT_DOMAIN: "Example.test" } }))).toBe(tenantSiteUrl(SLUG, "example.test"));
    for (const blank of ["", "   "]) expect(await profileWebsiteLink(SLUG, deps({ env: { TENANT_ROOT_DOMAIN: blank } }))).toBe("https://woodward-plumbing.customerready.app/");
  });

  it("never sends a preview link: an unpublished record gives nothing, and no URL carries a query or token", async () => {
    for (const state of [{ status: "preview", publishedAt: null }, { status: "live", publishedAt: null }, { status: "paused", publishedAt: "2026-12-01T00:00:00Z" }] as const) {
      expect(await profileWebsiteLink(SLUG, deps({ publishState: async () => state }))).toBeNull();
    }
    const link = await profileWebsiteLink(SLUG, deps());
    expect(link).not.toMatch(/[?#]|token|preview/i);
  });

  it("the middleware's own rule must agree: not public (paused plan, test mode) gives nothing", async () => {
    expect(await profileWebsiteLink(SLUG, deps({ isPublic: async () => false }))).toBeNull();
  });

  it("an unverified, certless or unserved domain falls back to the CustomerReady address", async () => {
    const fallback = "https://woodward-plumbing.customerready.app/";
    for (const r of [row({ status: "pending" }), row({ status: "verifying" }), row({ ssl: "pending" as never }), row({ ssl: null }), row({ ssl: "failed" as never })]) {
      expect(await profileWebsiteLink(SLUG, deps({ row: r }))).toBe(fallback);
      expect(await profileWebsiteLink(SLUG, deps({ row: r, isPublic: async () => false }))).toBeNull();
    }
    expect(await profileWebsiteLink(SLUG, deps({ row: row(), resolve: async () => "another-tenant" }))).toBe(fallback);
    expect(await profileWebsiteLink(SLUG, deps({ row: row(), resolve: async () => null }))).toBe(fallback);
    expect(await profileWebsiteLink(SLUG, deps({ row: row(), resolve: async () => null, isPublic: async () => false }))).toBeNull();
    expect(await profileWebsiteLink(SLUG, deps({ row: row({ status: "pending" }), publishState: async () => ({ status: "preview", publishedAt: null }) }))).toBeNull();
  });

  it("any read error gives nothing", async () => {
    expect(await profileWebsiteLink(SLUG, deps({ row: new Error("db down") }))).toBeNull();
    expect(await profileWebsiteLink(SLUG, deps({ row: row(), resolve: async () => { throw new Error("edge down"); } }))).toBeNull();
    expect(await profileWebsiteLink(SLUG, deps({ isPublic: async () => { throw new Error("rpc down"); } }))).toBeNull();
    expect(await profileWebsiteLink(SLUG, deps({ publishState: async () => { throw new Error("state down"); } }))).toBeNull();
  });

  it("refuses a slug that is not a plain tenant slug", async () => {
    for (const bad of ["", "A", "a/b", "x.evil.com", "-bad-"]) expect(await profileWebsiteLink(bad, deps())).toBeNull();
  });
});
