import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { activePlan, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { approveIndexing, revokeIndexing } from "@/app/_lib/indexing/approve";
import { indexingStore } from "@/app/_lib/indexing/store";
import { prospectNoticeText } from "@/app/_lib/indexing/prospect-notice";
import type { ProofFeed } from "@/lib/schemas/site";
import { TEXTING_PROGRAM_TENANTS } from "@/lib/compliance/texting";
import { hoodieDraft } from "@/app/_lib/shop/testing";
import { setStorefrontDepsForTests } from "@/app/_lib/shop/storefront-serve";
import { memoryCatalogStore } from "@/lib/providers/db/shop-catalog";
import { GET } from "./route";

/**
 * Issue #41, part 2: with PROSPECT_SITES_PUBLIC flipped here only (never in
 * committed code) and an approval forced into the record, a prospect site
 * carries the approved notice at the top of every page and is still noindex:
 * only a paying customer's site is ever listed (2026-12-26).
 */

vi.mock("@/app/_lib/indexing/flag", () => ({ PROSPECT_SITES_PUBLIC: true }));

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-11-10T20:00:00.000Z");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-prospect-public-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  process.env.NORTHLIGHT_INDEXING_DIR = join(dir, "indexing");
  process.env.PREVIEW_SHARE_SECRET = "0123456789abcdef0123456789abcdef";
  useFixtureModels();
});

afterEach(() => {
  (TEXTING_PROGRAM_TENANTS as Set<string>).delete(SLUG);
  setStorefrontDepsForTests(undefined);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR", "PREVIEW_SHARE_SECRET"]) {
    delete process.env[k];
  }
});

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${HOST}${path}`), { headers: new Headers({ host: HOST, "x-northlight-host": HOST, "x-northlight-slug": SLUG, ...headers }) });
}
const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const published = (path: string) => GET(request(path, { [INDEXABLE_HEADER]: "1" }), params(path));

async function seedProspect(): Promise<void> {
  await saveProspect({ slug: SLUG, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed });
  await GET(request("/"), params("/"));
  expect(await publishOutreach(SLUG, "operator:op1", { live: true, now: () => AT })).toMatchObject({ ok: true });
}

const NOTICE = /<aside class="cr-prospect-note" aria-label="About this site"><p>([\s\S]*?)<\/p><\/aside>/;

describe("PROSPECT_SITES_PUBLIC on", () => {
  it("unapproved: noindex and today's bottom note, no top notice", async () => {
    await seedProspect();
    const res = await published("/");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await res.text();
    expect(html).toContain('<aside class="outreach-note"');
    expect(html).not.toContain("cr-prospect-note");
  });

  it("approval forced: still noindex on every page, the exact approved notice first in the body, claim and removal links", async () => {
    await seedProspect();
    expect(await approveIndexing(SLUG, "operator:op_1", { now: () => AT })).toMatchObject({ ok: false, reason: "not_paying" });
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    const name = vandenbergFacts().displayName;
    for (const path of ["/", "/roof-repair", "/about"]) {
      const res = await published(path);
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      const html = await res.text();
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(html).not.toContain('<aside class="outreach-note"');
      const body = html.slice(html.indexOf("<body"));
      const notice = NOTICE.exec(body);
      expect(notice, path).not.toBeNull();
      // First thing in the body, before the skip link and the hero: the top of every page.
      expect(body.indexOf('<aside class="cr-prospect-note"')).toBeLessThan(body.indexOf('class="skip"'));
      const text = (notice?.[1] ?? "").replace(/<[^>]+>/g, "").replace(/&#39;/g, "'");
      expect(text).toBe(prospectNoticeText(name));
      expect(text).toBe(
        `CustomerReady made this site for ${name} from public info. ${name} doesn't run it. Own this business? Claim it, or ask us to remove it. We take it down within 1 business day.`,
      );
      // No credential on a public page (Product blocker 2): Claim it is the request form with the plain slug, never /claim with a share token.
      expect(notice?.[1]).toContain(`<a href="https://customerready.app/start?site=${SLUG}" rel="nofollow">Claim it</a>`);
      expect(html).not.toMatch(/[?&]k=/);
      expect(html).not.toContain("/claim/");
      expect(notice?.[1]).toContain(`<a href="https://customerready.app/takedown/${SLUG}" rel="nofollow">ask us to remove it</a>`);
      // Outside the business's branding: its own style, none of the theme's variables.
      expect(html).toContain("<style>.cr-prospect-note{font-family:system-ui");
    }
    // Every page includes the legal pages (Product blocker 4): /privacy, and /terms once the texting program serves it.
    (TEXTING_PROGRAM_TENANTS as Set<string>).add(SLUG);
    for (const path of ["/privacy", "/terms"]) {
      const legal = await published(path);
      expect(legal.status, path).toBe(200);
      expect(legal.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      const legalHtml = await legal.text();
      expect(NOTICE.exec(legalHtml.slice(legalHtml.indexOf("<body"))), path).not.toBeNull();
    }
    // And the shop pages (issue #176, this PR lands after #184): the notice, index on the shop, never on the cart.
    const catalog = memoryCatalogStore();
    const hoodie = await catalog.saveProduct(SLUG, hoodieDraft(), { by: "owner:test", at: AT });
    setStorefrontDepsForTests({ enabled: true, store: catalog, secret: "c".repeat(40), business: async () => name });
    for (const path of ["/shop", `/shop/p/${hoodie.id}`, "/cart"]) {
      const shop = await published(path);
      expect(shop.status, path).toBe(200);
      expect(shop.headers.get("x-robots-tag"), path).toBe("noindex, nofollow");
      const shopHtml = await shop.text();
      expect(NOTICE.exec(shopHtml.slice(shopHtml.indexOf("<body"))), path).not.toBeNull();
      expect(shopHtml).not.toMatch(/[?&]k=/);
    }
    // The site's lead form stays off (LEAD_CAPTURE_LIVE): no form-action grant on the response.
    expect((await published("/")).headers.get("content-security-policy")).toContain("form-action 'none'");
    expect(await (await published("/robots.txt")).text()).toBe("User-agent: *\nAllow: /\n");
    expect((await published("/sitemap.xml")).status).toBe(404);
  });

  it("revoke returns the prospect site to noindex and the bottom note; once the owner pays the top notice is gone, and the site stays noindex until they approve it", async () => {
    await seedProspect();
    expect(await approveIndexing(SLUG, "operator:op_1", { now: () => AT })).toMatchObject({ ok: false, reason: "not_paying" });
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    expect(await revokeIndexing(SLUG, "operator:op_1", "operator", { now: () => AT })).toBe("revoked");
    const res = await published("/");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await res.text()).toContain('<aside class="outreach-note"');
    expect(await approveIndexing(SLUG, "operator:op_1", { now: () => AT })).toMatchObject({ ok: false, reason: "not_paying" });
    await indexingStore().approve(SLUG, { actor: "operator:op_1", paths: ["/"], at: AT });
    await overwriteSubscription(activePlan(SLUG));
    const paid = await published("/");
    expect(paid.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await paid.text();
    expect(html).not.toContain("cr-prospect-note");
    expect(html).not.toContain('<aside class="outreach-note"');
  });
});
