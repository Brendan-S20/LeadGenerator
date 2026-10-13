import { beforeEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db/fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { DomainProviderError, fakeDomainProvider, type DomainProvider } from "@/lib/providers/domains";
import { ATTACH_LIMIT_PER_HOUR, checkOwnerDomain, connectOwnerDomain, ownerDomainView, removeTenantDomain } from "./owner";

const live = { state: "active" as const, publishedAt: "2026-10-01T00:00:00.000Z", live: true };
const env = { CONTROL_DOMAIN: "customerready.app", TENANT_ROOT_DOMAIN: "customerready.app" };
const now = () => new Date("2026-10-13T20:00:00.000Z");

let db: ReturnType<typeof fakeDb>;
let provider: ReturnType<typeof fakeDomainProvider>;
const deps = () => ({ table: db.tenantDomains, provider, now, env });

beforeEach(async () => {
  db = fakeDb();
  provider = fakeDomainProvider();
  await ensureTenant("alpha-roofing", db);
  await ensureTenant("bravo-roofing", db);
});

describe("owner domains", () => {
  it("is not offered before the site is live and paid", async () => {
    expect(await ownerDomainView("alpha-roofing", { state: "claimed", publishedAt: null, live: true }, deps())).toEqual({ kind: "not_yet" });
    expect(await connectOwnerDomain("alpha-roofing", "acct", { ...live, publishedAt: null }, "a.com", deps())).toEqual({ ok: false, reason: "not_yet" });
    // A test-mode subscription never serves a custom domain, so it is not offered one.
    expect(await ownerDomainView("alpha-roofing", { ...live, live: false }, deps())).toEqual({ kind: "not_yet" });
  });

  it("connects, stores the apex, and shows the records", async () => {
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "https://www.Alpha.com/", deps())).toEqual({ ok: true });
    const view = await ownerDomainView("alpha-roofing", live, deps());
    expect(view.kind).toBe("connected");
    if (view.kind !== "connected") return;
    expect(view.row.domain).toBe("alpha.com");
    expect(view.row.status).toBe("pending");
    expect(view.row.records.map((r) => r.type)).toEqual(["A", "CNAME"]);
    expect(provider.has("alpha.com")).toBe(true);
  });

  it("another tenant's domain and our own domains get the same answer", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    const taken = await connectOwnerDomain("bravo-roofing", "acct", live, "www.alpha.com", deps());
    const ours = await connectOwnerDomain("bravo-roofing", "acct", live, "bravo.customerready.app", deps());
    expect(taken).toEqual({ ok: false, reason: "unavailable" });
    expect(ours).toEqual(taken);
    expect(await db.tenantDomains.getForTenant("bravo-roofing")).toBeNull();
  });

  it("a provider refusal leaves no row behind", async () => {
    const refusing: DomainProvider = {
      attach: async () => {
        throw new DomainProviderError("taken", "domains.attach", "x");
      },
      check: async () => {
        throw new Error("unused");
      },
      remove: async () => undefined,
    };
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", { ...deps(), provider: refusing })).toEqual({ ok: false, reason: "unavailable" });
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
  });

  it("rate-limits attach per tenant", async () => {
    const failing: DomainProvider = { ...provider, attach: async () => { throw new DomainProviderError("unavailable", "x", "x"); } };
    for (let i = 0; i < ATTACH_LIMIT_PER_HOUR; i++) {
      await connectOwnerDomain("alpha-roofing", "acct", live, `a${i}.com`, { ...deps(), provider: failing });
    }
    expect(await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps())).toEqual({ ok: false, reason: "rate_limited" });
    expect(await connectOwnerDomain("bravo-roofing", "acct", live, "bravo.com", deps())).toEqual({ ok: true });
  });

  it("check writes what the provider reports; remove detaches first", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    provider.setStatus("alpha.com", "verified");
    expect(await checkOwnerDomain("alpha-roofing", "acct", live, deps())).toEqual({ ok: true });
    expect((await db.tenantDomains.getForTenant("alpha-roofing"))?.status).toBe("verified");
    expect(await removeTenantDomain("alpha-roofing", "acct", "remove", deps())).toEqual({ ok: true });
    expect(provider.has("alpha.com")).toBe(false);
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).toBeNull();
    expect(await db.tenantDomains.countEventsSince("alpha-roofing", "remove", new Date(0))).toBe(1);
  });

  it("one tenant cannot touch another's domain", async () => {
    await connectOwnerDomain("alpha-roofing", "acct", live, "alpha.com", deps());
    expect(await removeTenantDomain("bravo-roofing", "acct", "remove", deps())).toEqual({ ok: false, reason: "none" });
    expect(await db.tenantDomains.remove("bravo-roofing", "alpha.com")).toBe(false);
    expect(await db.tenantDomains.getForTenant("alpha-roofing")).not.toBeNull();
  });
});
