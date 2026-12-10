import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { fakeDb } from "@/lib/providers/db/fake";
import { ensureTenant } from "@/app/_lib/testing/store-backend";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";

/**
 * Issue #42 acceptance, "end-to-end test", at the site route: a verified
 * custom domain on a published, live, paid tenant answers 200 with the
 * tenant's site; removing the domain, downgrading it, or unpublishing
 * answers the 404 on the very next request (ADR-0030, ADR-0035).
 *
 * The middleware's `resolve_custom_domain` is Postgres-only and runs before
 * this route, so the request arrives as the middleware sends it: the slug and
 * the published-branch header set. What is under test is the route's second
 * lock (`customDomainStillServes`) reading the real domain-table code, here
 * the in-memory fake, so no DNS, Vercel call or real domain is involved.
 */

let db: ReturnType<typeof fakeDb>;

vi.mock("@/app/_lib/domains/serving", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/app/_lib/domains/serving")>();
  return {
    customDomainStillServes: (slug: string, host: string | null, deps: Parameters<typeof actual.customDomainStillServes>[2] = {}) =>
      actual.customDomainStillServes(slug, host, { ...deps, table: db.tenantDomains }),
  };
});
vi.mock("@/app/_lib/ops/domains", () => ({
  tenantDomainForOps: async (slug: string) => db.tenantDomains.getForTenant(slug),
  listTenantDomains: async () => null,
}));

const SLUG = "alpha-roofing";
const PREVIEW_HOST = `${SLUG}.customerready.app`;
const DOMAIN = "alpharoofing.example";
const AT = new Date("2026-10-17T21:00:00.000Z");
let dir: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-custom-domain-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  useFixtureModels();
  db = fakeDb();
  await ensureTenant(SLUG, db);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR"]) delete process.env[k];
});

const params = (segments: string[]) => ({ params: Promise.resolve({ path: segments.length ? segments : undefined }) });

/** A request as the middleware forwards it for a custom domain it resolved to `slug`. */
function onDomain(host: string, path = "/", slug = SLUG): NextRequest {
  return new NextRequest(new URL(`http://${host}${path}`), {
    headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug, [INDEXABLE_HEADER]: "1" }),
  });
}

async function get(host: string, path = "/", slug = SLUG) {
  const { GET } = await import("./route");
  return GET(onDomain(host, path, slug), params(path === "/" ? [] : [path.slice(1)]));
}

/** Seeds the site, builds the preview through the route, activates the plan and publishes live. */
async function publishLive(): Promise<void> {
  const { GET } = await import("./route");
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
  const preview = await GET(
    new NextRequest(new URL(`http://${PREVIEW_HOST}/`), { headers: new Headers({ host: PREVIEW_HOST, "x-northlight-slug": SLUG }) }),
    params([]),
  );
  expect(await preview.text()).toContain("CustomerReady Preview");
  await overwriteSubscription(activePlan(SLUG));
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
}

async function attachVerified(): Promise<void> {
  await db.tenantDomains.insert(SLUG, DOMAIN, AT);
  await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "verified", records: [], at: AT });
}

describe("/site on a custom domain (#42)", () => {
  it("a verified domain on a published, live, paid tenant serves the tenant's site, apex and www, with no preview banner", async () => {
    await publishLive();
    await attachVerified();
    for (const host of [DOMAIN, `www.${DOMAIN}`]) {
      const res = await get(host);
      expect(res.status).toBe(200);
      const html = await res.text();
      expect(html).not.toContain("CustomerReady Preview");
      expect(html).not.toContain("/claim/");
    }
    expect((await get(DOMAIN, "/roof-repair")).status).toBe(200);
  });

  it("an attached domain that is not verified yet, or no longer verified, is the 404", async () => {
    await publishLive();
    await db.tenantDomains.insert(SLUG, DOMAIN, AT);
    expect((await get(DOMAIN)).status).toBe(404);
    await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "verified", records: [], at: AT });
    expect((await get(DOMAIN)).status).toBe(200);
    await db.tenantDomains.updateState(SLUG, DOMAIN, { status: "misconfigured", records: [], at: AT });
    expect((await get(DOMAIN)).status).toBe(404);
  });

  it("removing the domain is the 404 on the next request", async () => {
    await publishLive();
    await attachVerified();
    expect((await get(DOMAIN)).status).toBe(200);
    await db.tenantDomains.remove(SLUG, DOMAIN);
    const res = await get(DOMAIN);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });

  it("unpublishing is the 404 on the next request, with the domain still verified", async () => {
    await publishLive();
    await attachVerified();
    expect((await get(DOMAIN)).status).toBe(200);
    expect(await unpublishTenant(SLUG, "paused", "ops:op1")).toBe("unpublished");
    const res = await get(DOMAIN);
    expect(res.status).toBe(404);
    expect(res.headers.get("cache-control")).toBe("no-store, private");
  });

  it("a never-published tenant's verified domain is the 404", async () => {
    await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    await attachVerified();
    expect((await get(DOMAIN)).status).toBe(404);
  });

});
