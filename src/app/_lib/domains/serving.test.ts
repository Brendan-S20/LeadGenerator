import { beforeEach, describe, expect, it } from "vitest";
import { fakeDb } from "@/lib/providers/db/fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { customDomainStillServes } from "./serving";

const env = { CONTROL_DOMAIN: "customerready.app", TENANT_ROOT_DOMAIN: "customerready.app" };
const AT = new Date("2026-10-17T21:00:00.000Z");
let db: ReturnType<typeof fakeDb>;

beforeEach(async () => {
  db = fakeDb();
  await ensureTenant("alpha-roofing", db);
  await ensureTenant("bravo-roofing", db);
  await db.tenantDomains.insert("alpha-roofing", "alpha.com", AT);
  await db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "verified", records: [], at: AT });
});

describe("customDomainStillServes", () => {
  const check = (slug: string, host: string | null, table = db.tenantDomains as typeof db.tenantDomains | null) =>
    customDomainStillServes(slug, host, { table, env });

  it("serves the tenant's own verified domain, on the apex and through www", async () => {
    expect(await check("alpha-roofing", "alpha.com")).toBe("serve");
    expect(await check("alpha-roofing", "ALPHA.com.:443")).toBe("serve");
    expect(await check("alpha-roofing", "www.alpha.com")).toBe("serve");
  });

  it("refuses another tenant's domain, a removed one and one no longer verified", async () => {
    expect(await check("bravo-roofing", "alpha.com")).toBe("refuse");
    expect(await check("alpha-roofing", "other.com")).toBe("refuse");
    await db.tenantDomains.updateState("alpha-roofing", "alpha.com", { status: "misconfigured", records: [], at: AT });
    expect(await check("alpha-roofing", "alpha.com")).toBe("refuse");
    await db.tenantDomains.remove("alpha-roofing", "alpha.com");
    expect(await check("alpha-roofing", "alpha.com")).toBe("refuse");
  });

  it("leaves our own hosts to resolve_published_tenant, and refuses with no domain table or no host", async () => {
    expect(await check("alpha-roofing", "alpha-roofing.customerready.app")).toBe("serve");
    expect(await check("alpha-roofing", "alpha.com", null)).toBe("refuse");
    expect(await check("alpha-roofing", null)).toBe("refuse");
    expect(await check("alpha-roofing", "127.0.0.1")).toBe("refuse");
  });
});
