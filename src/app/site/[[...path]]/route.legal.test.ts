import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { INDEXABLE_HEADER } from "@/middleware";
import { saveProspect } from "@/app/_lib/sites/store";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite, unpublishTenant } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { activePlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { TEXTING_PROGRAM_TENANTS } from "@/lib/compliance/texting";
import { OPERATOR_EMAIL } from "@/app/control/_components/landing-copy";
import { GET } from "./route";

/**
 * Issue #74 at the renderer: every client site serves `/privacy` in the
 * business's name, and a tenant whose texting program is on also serves
 * `/terms`, public on a published host (Twilio's reviewer opens them with no
 * share token), each linked from the footer of every page. The program list
 * is empty in the committed code; these tests add the tenant for the "on"
 * case and take it out again. Files mode end to end, as `route.publish.test.ts`.
 */

const SLUG = "alpha-roofing";
const HOST = `${SLUG}.customerready.app`;
const AT = new Date("2026-10-17T21:00:00.000Z");
let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "northlight-legal-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
  process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
  useFixtureModels();
});

afterEach(() => {
  (TEXTING_PROGRAM_TENANTS as Set<string>).delete(SLUG);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR"]) delete process.env[k];
});

function request(path: string, headers: Record<string, string> = {}): NextRequest {
  return new NextRequest(new URL(`http://${HOST}${path}`), {
    headers: new Headers({ host: HOST, "x-northlight-host": HOST, "x-northlight-slug": SLUG, ...headers }),
  });
}

const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
const published = { [INDEXABLE_HEADER]: "1" };
const BOTH_LINKS = '<p class="legal-links"><a href="/privacy">Privacy</a><a href="/terms">Terms</a></p>';
const PRIVACY_LINK = '<p class="legal-links"><a href="/privacy">Privacy</a></p>';
const textingOn = () => (TEXTING_PROGRAM_TENANTS as Set<string>).add(SLUG);

async function seedBuilt(phone: boolean): Promise<void> {
  const facts = vandenbergFacts();
  if (!phone) delete (facts as { phone?: string }).phone;
  await saveProspect({ slug: SLUG, facts, proof: ownerSuppliedProof() });
  expect((await GET(request("/"), params("/"))).status).toBe(200);
  await overwriteSubscription(activePlan(SLUG));
}

async function publish(): Promise<void> {
  expect(await confirmReview(SLUG, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
  expect(await publishSite(SLUG, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
}

// The fixture site needs its phone to generate; a tenant without one is
// covered at the page level in `src/app/_lib/legal/tenant.test.ts`.
describe.each([["with a phone on record", true]])("a client site's legal pages, texting on, %s", (_label, phone) => {
  it("a published site serves /privacy and /terms in the business's name, noindex while the flag is off, no-store, no form", async () => {
    await seedBuilt(phone);
    await publish();
    textingOn();
    const name = vandenbergFacts().displayName;
    for (const path of ["/privacy", "/terms"]) {
      const res = await GET(request(path, published), params(path));
      expect(res.status, path).toBe(200);
      const html = await res.text();
      expect(html).toContain(path === "/privacy" ? `Privacy for ${name.replace(/&/g, "&amp;")}` : `Texts from ${name.replace(/&/g, "&amp;")}`);
      expect(html).toContain("Reply HELP for help. Reply STOP to opt out.");
      expect(html).toContain(`${OPERATOR_EMAIL}`);
      expect(html).not.toContain("CustomerReady Preview");
      expect(html).not.toContain("/claim/");
      expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      expect(res.headers.get("cache-control")).toContain("no-store");
      expect(res.headers.get("content-security-policy")).toContain("form-action 'none'");
      expect(html).toContain(BOTH_LINKS);
    }
    const terms = await (await GET(request("/terms", published), params("/terms"))).text();
    const phoneOnRecord = vandenbergFacts().phone;
    if (phone && phoneOnRecord) expect(terms).toContain(`Questions: ${phoneOnRecord}, or CustomerReady`);
    else expect(terms).toContain("Questions: CustomerReady, which runs this site for");
  });

  it("every page of the published site and its preview links both from its footer", async () => {
    await seedBuilt(phone);
    await publish();
    textingOn();
    for (const path of ["/", "/roof-repair"]) {
      for (const headers of [published, {}]) {
        const html = await (await GET(request(path, headers), params(path))).text();
        expect(html, path).toContain(BOTH_LINKS);
      }
    }
  });

  it("unpublished, the published branch answers 404, and the preview keeps its banner and noindex", async () => {
    await seedBuilt(phone);
    await publish();
    textingOn();
    expect(await unpublishTenant(SLUG, "paused", "ops:op1")).toBe("unpublished");
    expect((await GET(request("/privacy", published), params("/privacy"))).status).toBe(404);
    const preview = await GET(request("/privacy"), params("/privacy"));
    expect(preview.status).toBe(200);
    const html = await preview.text();
    expect(html).toContain("CustomerReady Preview");
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(preview.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});

// The fixture site needs its phone to generate; a tenant without one is
// covered at the page level in `src/app/_lib/legal/tenant.test.ts`.
describe.each([["with a phone on record", true]])("a client site's legal pages, texting off (every tenant today), %s", (_label, phone) => {
  it("/privacy serves without texts or calls, /terms is the page 404, and the footer links Privacy only", async () => {
    await seedBuilt(phone);
    await publish();
    const res = await GET(request("/privacy", published), params("/privacy"));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("Privacy for ");
    expect(html).not.toContain("Twilio");
    expect(html).not.toContain("Reply HELP");
    expect(html).not.toContain("press 1");
    expect(html).toContain(PRIVACY_LINK);
    expect(html).not.toContain('href="/terms"');
    expect((await GET(request("/terms", published), params("/terms"))).status).toBe(404);
    expect((await GET(request("/terms"), params("/terms"))).status).toBe(404);
    for (const path of ["/", "/roof-repair"]) {
      const page = await (await GET(request(path, published), params(path))).text();
      expect(page, path).toContain(PRIVACY_LINK);
      expect(page, path).not.toContain('href="/terms"');
    }
  });
});

describe("a tenant with no record", () => {
  it("/privacy is the plain 404", async () => {
    const res = await GET(request("/privacy"), params("/privacy"));
    expect(res.status).toBe(404);
  });
});
