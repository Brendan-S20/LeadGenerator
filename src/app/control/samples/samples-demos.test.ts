import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLE_FORM_NOTE, SAMPLE_LABEL } from "@/lib/schemas/sample";
import { SAMPLE_FIXTURES, TEST_SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { SAMPLE_REVIEWS_LEAD, SAMPLE_REVIEWS_TEXT } from "@/lib/render/html";
import { GET, generateStaticParams } from "./[slug]/[[...path]]/route";
import { SAMPLE_BAR_HTML, sampleFormProblems } from "./_lib/document";

/**
 * Issue #43: the three made-up trade demos Hunter sends to prospects, rendered
 * through the real `/samples/<slug>[/<page>]` route handler with the committed
 * flag and the committed fixtures. Nothing is mocked: this is the response a
 * prospect's browser gets. The build-level suite (`_lib/samples.test.ts`)
 * checks the same documents before the route; this one checks what the route
 * actually sends, per demo and per page, against the issue's table and its
 * acceptance list.
 */

const FIXTURES = join(process.cwd(), "src/lib/pipeline/__fixtures__");

/** The issue's table, verbatim. */
const DEMOS = [
  { slug: "tessaloma-plumbing", name: "Tessaloma Plumbing", town: "Tessaloma", region: "AZ", pack: "trades_emergency", phone: "(520) 555-0141", tel: "tel:+15205550141", email: "office@example.com" },
  { slug: "cobbanridge-roofing", name: "Cobbanridge Roofing", town: "Cobbanridge", region: "GA", pack: "trades_replacement", phone: "(706) 555-0164", tel: "tel:+17065550164", email: "estimates@example.com" },
  { slug: "halvernook-heating-cooling", name: "Halvernook Heating and Cooling", town: "Halvernook", region: "VT", pack: "trades_emergency", phone: "(802) 555-0183", tel: "tel:+18025550183", email: "service@example.com" },
] as const;

/**
 * The sample reviews placeholder, from the renderer's own constants so a
 * re-worded plate (issue #144) moves this test with it. The post-#144 wording
 * is pinned in the home page test below.
 */
const SAMPLE_REVIEWS = `<p><strong>${SAMPLE_REVIEWS_LEAD}</strong> ${SAMPLE_REVIEWS_TEXT}</p>`;

function readJson(rel: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, rel), "utf8")) as Record<string, unknown>;
}

async function get(slug: string, path: string[] = []): Promise<Response> {
  return GET(new Request(`https://customerready.app/samples/${slug}`), { params: Promise.resolve({ slug, path }) });
}

/** The page text a reader sees: no style, no tags. */
function visibleText(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

describe("issue #43: the gallery serves exactly the three demos", () => {
  it("SAMPLE_FIXTURES is the issue's table, in order, and the six older samples are test fixtures only", () => {
    expect(SAMPLE_FIXTURES.map((s) => s.slug)).toEqual(DEMOS.map((d) => d.slug));
    for (const old of TEST_SAMPLE_FIXTURES) expect(DEMOS.map((d) => d.slug)).not.toContain(old.slug);
  });

  it("generates params only for the three demos, each with a home and a contact page", () => {
    const params = generateStaticParams();
    expect([...new Set(params.map((p) => p.slug))].sort()).toEqual(DEMOS.map((d) => d.slug).sort());
    for (const d of DEMOS) {
      expect(params).toContainEqual({ slug: d.slug, path: [] });
      expect(params).toContainEqual({ slug: d.slug, path: ["contact"] });
    }
  });

  it("refuses every retired test sample and the real-tenant-shaped fixture with the noindex 404", async () => {
    for (const slug of [...TEST_SAMPLE_FIXTURES.map((s) => s.slug), "vandenberg-roofing", "bare-listing"]) {
      const res = await get(slug);
      expect(res.status, slug).toBe(404);
      expect(res.headers.get("x-robots-tag"), slug).toBe("noindex, nofollow");
    }
  });

  it("the three demos use phone lines no other sample fixture uses", () => {
    const others = TEST_SAMPLE_FIXTURES.map((s) => readJson(`${s.slug}/facts.json`).phone as string);
    for (const d of DEMOS) expect(others, d.slug).not.toContain(d.phone);
    expect(new Set(DEMOS.map((d) => d.phone)).size).toBe(DEMOS.length);
  });
});

describe.each(DEMOS)("issue #43: $slug through the route", (demo) => {
  const facts = readJson(`${demo.slug}/facts.json`);
  const plan = readJson(`${demo.slug}/plan.json`) as { pack: string; pages: Array<{ path: string }> };
  const paths = plan.pages.map((p) => p.path);

  it("facts are the table's fictional values, with nothing that reads as a track record or a real place", () => {
    expect(facts.sample).toBe(true);
    expect(facts.displayName).toBe(demo.name);
    expect(facts.city).toBe(demo.town);
    expect(facts.region).toBe(demo.region);
    expect(facts.phone).toBe(demo.phone);
    expect(facts.email).toBe(demo.email);
    expect(facts.serviceArea).toEqual([demo.town]);
    expect(plan.pack).toBe(demo.pack);
    for (const banned of ["street", "postalCode", "website", "yearFounded", "jobsCompleted", "licenses", "certifications", "awards", "memberships", "insurers", "lenders", "people"]) {
      expect(facts[banned], `${demo.slug}: ${banned}`).toBeUndefined();
    }
    expect(readJson(`${demo.slug}/proof.json`)).toEqual({ reviews: [] });
  });

  it.each(paths)(`${demo.slug} %s: 200, noindex header, tenant CSP, bar first, Sample: prefixes, no canonical, no JSON-LD`, async (path) => {
    const res = await get(demo.slug, path === "/" ? [] : path.slice(1).split("/"));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("content-security-policy")).toBe(TENANT_SITE_CSP);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    const html = await res.text();

    const body = /<body\b[^>]*>/.exec(html)!;
    expect(body).not.toBeNull();
    expect(html.slice(body.index + body[0].length).trimStart().startsWith(SAMPLE_BAR_HTML)).toBe(true);
    expect(html.split(SAMPLE_LABEL)).toHaveLength(2);

    expect(html).toMatch(/<title>Sample: [^<]+<\/title>/);
    expect(html).toMatch(/<meta property="og:title" content="Sample: /);
    expect(html).toMatch(/<meta name="description" content="Sample: /);
    expect(html).toMatch(/<meta property="og:description" content="Sample: /);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/rel="canonical"|ld\+json|schema\.org/i);
  });

  it.each(paths)(`${demo.slug} %s: inert forms, own fictional contact only, links stay inside the demo`, async (path) => {
    const html = await (await get(demo.slug, path === "/" ? [] : path.slice(1).split("/"))).text();

    expect(sampleFormProblems(html)).toEqual([]);
    const forms = (html.replace(/<style\b[\s\S]*?<\/style>/gi, "").match(/<form\b/g) ?? []).length;
    expect(html.split(SAMPLE_FORM_NOTE).length - 1).toBe(forms);

    // Head links are same-origin assets only (the generated favicon and self-hosted fonts).
    for (const [, href] of html.matchAll(/<link\b[^>]*\shref="([^"]*)"/g)) expect(href, href).toMatch(/^\/(?:_icon\/v\d+\/[a-z0-9-]+\.svg|_fonts\/[a-f0-9]+\.woff2)$/i);
    for (const [, href] of html.matchAll(/<a\b[^>]*\shref="([^"]*)"/g)) {
      if (href === undefined || href.startsWith("#")) continue;
      if (href.startsWith("tel:")) expect(href).toBe(demo.tel);
      else if (href.startsWith("mailto:")) expect(href).toBe(`mailto:${demo.email}`);
      else expect(href, href).toMatch(new RegExp(`^/samples/${demo.slug}(?:/[a-z0-9-]+)*(?:#[\\w-]*)?$`));
    }
    expect(html).not.toMatch(/\s(?:href|src|action)=["']https?:/i);
    expect(html).not.toMatch(/\/claim\b|checkout|\/_lead\b|href="sms:/i);
    // SG5: never a tenant-shaped address.
    expect(html).not.toMatch(new RegExp(`${demo.slug}\\.customerready\\.app`));
  });

  it.each(paths)(`${demo.slug} %s: no review, star, tenure, job count or licence; the call bar rings the sample's own line`, async (path) => {
    const html = await (await get(demo.slug, path === "/" ? [] : path.slice(1).split("/"))).text();
    const text = visibleText(html);
    expect(html).not.toContain("★");
    expect(html).not.toMatch(/class="(?:review|stars|rev-summary)"/);
    // Issue #196 (acceptance 2): the sticky call bar at 390, on the demo's 555-01xx line. #78 confirmed the plans' line.
    expect(html).toContain('<div class="callbar">');
    // Issue #408: the number is one unbreakable run, so a narrow bar wraps after "Call", not at "555-".
    expect(html).toContain(`<div class="callbar"><a href="${demo.tel}"><span class="cb-label">Call <span class="cb-num">${demo.phone}</span></span></a>`);
    expect(html).toContain(".callbar .cb-num{white-space:nowrap}");
    expect(html).not.toContain("Nothing here yet.");
    expect(text).not.toMatch(/\bsince (?:19|20)\d{2}\b|years in business|\d+\+? years\b|jobs (?:done|completed)/i);
    expect(text).not.toMatch(/SAMPLE-\d+|licen[cs]ed|licen[cs]e (?:#|number|no\.)|\bROC\b|insured|bonded|certified|award/i);
    expect(text).not.toMatch(/testimonial|\d(?:\.\d)? stars?\b|\(\d+ reviews\)/i);
    for (const code of [0x2013, 0x2014]) expect(text).not.toContain(String.fromCharCode(code));
  });

  it("the home page names the business, its town and its phone, and carries the sample reviews placeholder", async () => {
    const html = await (await get(demo.slug)).text();
    const text = visibleText(html);
    expect(text).toContain(demo.name);
    expect(text).toContain(demo.town);
    expect(text).toContain(demo.phone);
    expect(html).toContain('<div class="review-empty">');
    expect(html).toContain(SAMPLE_REVIEWS);
    // Issue #72 (#144): the plate promises no Coming feature and no Google review feed.
    expect(SAMPLE_REVIEWS_LEAD).toBe("Reviews go here.");
    expect(text).not.toMatch(/coming soon/i);
    expect(text).not.toMatch(/Google reviews will show/i);
  });

  it("an unknown page under the demo is the same noindex 404", async () => {
    const res = await get(demo.slug, ["not-a-page"]);
    expect(res.status).toBe(404);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
  });
});
