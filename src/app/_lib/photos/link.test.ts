import { describe, expect, it } from "vitest";
import { mintPhotoLink } from "./link";
import { photoLinkDigest } from "./token";
import { fixedRandom, photoWorld, TENANT_A } from "./testing";

// ADR-0019 decision 1: claimed tenants only, digest only, 14 days, 24
// photos, one open link per tenant.

describe("minting a photo link", () => {
  it("refuses a tenant with no account attached, and writes nothing", async () => {
    const world = photoWorld();
    world.tenants.set("gamma-prospect", { tenantId: "c3333333-3333-4333-8333-333333333333", accountId: null, state: "none", pack: "trades_replacement", business: "Gamma" });
    const outcome = await mintPhotoLink("gamma-prospect", { tables: world.tables, tenant: world.tenant });
    expect(outcome).toEqual({ kind: "unclaimed" });
    expect(world.state.requests).toHaveLength(0);
  });

  it("refuses an account-less record even if its state claims otherwise, a canceled tenant, an unknown slug and a missing pack", async () => {
    const world = photoWorld();
    world.tenants.set("odd", { tenantId: "d4444444-4444-4444-8444-444444444444", accountId: null, state: "active", pack: "trades_replacement", business: "Odd" });
    world.tenants.set("gone", { tenantId: "e5555555-5555-4555-8555-555555555555", accountId: "acct_x", state: "canceled", pack: "trades_replacement", business: "Gone" });
    world.tenants.set("nopack", { tenantId: "f6666666-6666-4666-8666-666666666666", accountId: "acct_y", state: "active", pack: null, business: "No Pack" });
    world.tenants.set("badpack", { tenantId: "f7777777-7777-4777-8777-777777777777", accountId: "acct_z", state: "active", pack: "not_a_pack", business: "Bad" });
    const deps = { tables: world.tables, tenant: world.tenant };
    expect(await mintPhotoLink("odd", deps)).toEqual({ kind: "unclaimed" });
    expect(await mintPhotoLink("gone", deps)).toEqual({ kind: "canceled" });
    expect(await mintPhotoLink("nobody", deps)).toEqual({ kind: "unknown_tenant" });
    expect(await mintPhotoLink("nopack", deps)).toEqual({ kind: "no_pack" });
    expect(await mintPhotoLink("badpack", deps)).toEqual({ kind: "no_pack" });
    expect(world.state.requests).toHaveLength(0);
  });

  it("stores the digest only, with a 14-day expiry and a 24-photo cap, bound to the tenant and account", async () => {
    const world = photoWorld();
    const outcome = await mintPhotoLink("alpha-roofing", { tables: world.tables, tenant: world.tenant, now: () => world.now });
    if (outcome.kind !== "minted") throw new Error(outcome.kind);
    const stored = world.state.requests[0];
    expect(stored).toMatchObject({
      tenantId: TENANT_A,
      slug: "alpha-roofing",
      pack: "trades_replacement",
      accountId: "acct_aaaaaaaaaaaaaaaaaaaaaaaa",
      createdAt: "2026-09-25T12:00:00.000Z",
      expiresAt: "2026-10-09T12:00:00.000Z",
      maxPhotos: 24,
      consentGrantId: null,
    });
    expect(stored?.tokenSha256).toBe(photoLinkDigest(outcome.token));
    expect(JSON.stringify(world.state)).not.toContain(outcome.token);
  });

  it("a newer link supersedes the older one, which then opens nothing", async () => {
    const world = photoWorld();
    const deps = { tables: world.tables, tenant: world.tenant, now: () => world.now };
    const first = await mintPhotoLink("alpha-roofing", { ...deps, random: fixedRandom(1) });
    const second = await mintPhotoLink("alpha-roofing", { ...deps, random: fixedRandom(2) });
    expect(first.kind === "minted" && first.superseded).toBe(0);
    expect(second.kind === "minted" && second.superseded).toBe(1);
    expect(world.state.requests[0]?.supersededAt).toBe(world.now.toISOString());
    expect(world.state.requests[1]?.supersededAt).toBeNull();
    // Another tenant's open link is untouched.
    await mintPhotoLink("beta-plumbing", { ...deps, random: fixedRandom(3) });
    await mintPhotoLink("alpha-roofing", { ...deps, random: fixedRandom(4) });
    expect(world.state.requests.find((r) => r.slug === "beta-plumbing")?.supersededAt).toBeNull();
  });
});
