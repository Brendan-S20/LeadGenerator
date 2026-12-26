import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { saveProspect } from "@/app/_lib/sites/store";
import { paidPlan, ownerSuppliedProof, useFixtureModels, vandenbergFacts } from "@/app/_lib/publish/testing";
import { overwriteSubscription } from "@/app/_lib/billing/store";
import { publishSite } from "@/app/_lib/publish/publish";
import { confirmReview } from "@/app/_lib/publish/review";
import { INDEXABLE_HEADER } from "@/middleware";
import { setBlogServeDepsForTests, blogSitemapPaths, serveBlogPage, type BlogServeDeps } from "@/app/_lib/blog/serve";
import { publishOutreach } from "@/app/_lib/publish/outreach";
import { OUTREACH_NOTICE_COPY } from "@/app/_lib/publish/outreach-notice";
import type { ProofFeed } from "@/lib/schemas/site";
import { approveIndexing } from "@/app/_lib/indexing/approve";
import { memoryBlogStore, type BlogPost, type BlogStore } from "@/lib/providers/db/blog-posts";
import { GET } from "./route";

// Listing needs the switch, flipped here only.
vi.mock("@/app/control/_components/launch-flags", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/app/control/_components/launch-flags")>()),
  PUBLIC_SITES_INDEXABLE: true,
}));
// A listed site is a paying customer's real build; the test build is a fixture replay, which is never listed.
vi.mock("@/app/_lib/publish/pages", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/app/_lib/publish/pages")>();
  return {
    ...real,
    readPublishable: async (...args: Parameters<typeof real.readPublishable>) => {
      const read = await real.readPublishable(...args);
      return read.ok ? { ok: true as const, site: { ...read.site, channel: "api" } } : read;
    },
  };
});

/**
 * Issue #180: the blog on a tenant site, files mode end to end through the
 * tenant route. The list and post pages sit in the site's own chrome with
 * no script; a future-dated post is not served; another tenant's post is a
 * 404; with SOCIAL_POSTING_LIVE off every /blog path is the ordinary 404 and
 * no page grows a Blog link.
 */

const A = "alpha-roofing";
const B = "bravo-roofing";
const AT = new Date("2026-11-11T12:00:00Z");
let dir: string;
let store: BlogStore;
let post: BlogPost;
let enabled = true;

const hostOf = (slug: string) => `${slug}.customerready.app`;
const deps = (): BlogServeDeps => ({ enabled, store, business: async (slug) => ({ name: slug === A ? "Alpha Roofing" : "Bravo Roofing", today: "2026-11-11" }) });
const params = (path: string) => ({ params: Promise.resolve({ path: path === "/" ? undefined : path.slice(1).split("/") }) });
function get(slug: string, path: string, published = false): NextRequest {
  const host = hostOf(slug);
  return new NextRequest(new URL(`http://${host}${path}`), { headers: new Headers({ host, "x-northlight-host": host, "x-northlight-slug": slug, ...(published ? { [INDEXABLE_HEADER]: "1" } : {}) }) });
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "northlight-blog-route-"));
  process.env.NORTHLIGHT_PROSPECTS_DIR = join(dir, "prospects");
  process.env.NORTHLIGHT_SITES_DIR = join(dir, "sites");
  useFixtureModels();
  enabled = true;
  store = memoryBlogStore();
  post = (await store.save(A, { title: "How to spot hail damage", body: "Look for dark spots on the shingles after a storm.\n\nCall us if you see granules in the gutters.", photoMediaId: null, publishOn: "2026-11-10" }, "acct_a", AT)).post;
  await store.save(A, { title: "Coming next week", body: "Not yet.", photoMediaId: null, publishOn: "2026-11-20" }, "acct_a", AT);
  setBlogServeDepsForTests(deps());
  for (const slug of [A, B]) {
    await saveProspect({ slug, facts: vandenbergFacts(), proof: ownerSuppliedProof() });
    expect((await GET(get(slug, "/"), params("/"))).status).toBe(200);
  }
});

afterEach(() => {
  setBlogServeDepsForTests(undefined);
  rmSync(dir, { recursive: true, force: true });
  for (const k of ["NORTHLIGHT_PROSPECTS_DIR", "NORTHLIGHT_SITES_DIR", "NORTHLIGHT_SUBSCRIPTIONS_DIR", "NORTHLIGHT_PUBLISH_DIR", "NORTHLIGHT_INDEXING_DIR"]) delete process.env[k];
});

describe("the blog on the preview host", () => {
  it("lists the posts showing today, newest first, inside the site's chrome, with no script", async () => {
    const res = await GET(get(A, "/blog"), params("/blog"));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("script-src 'none'");
    const html = await res.text();
    expect(html).toContain("<h1>Blog</h1>");
    expect(html).toContain(`href="/blog/${post.slug}"`);
    expect(html).not.toContain("Coming next week");
    expect(html).toMatch(/<a href="\/blog" aria-current="page">Blog<\/a>/);
    expect(html).toContain("<title>Blog | Alpha Roofing</title>");
    expect(html).not.toMatch(/<script(?! type="application\/ld\+json")/);
  });

  it("a post page has its title, date, paragraphs and BlogPosting data, and its canonical path", async () => {
    const res = await GET(get(A, `/blog/${post.slug}`), params(`/blog/${post.slug}`));
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<h1>How to spot hail damage</h1>");
    expect(html).toContain('<time datetime="2026-11-10">November 10, 2026</time>');
    expect(html).toContain("<p>Call us if you see granules in the gutters.</p>");
    expect(html).toContain('"@type":"BlogPosting"');
    expect(html).toMatch(new RegExp(`<link rel="canonical" href="[^"]*/blog/${post.slug}">`));
  });

  it("the home page gains the Blog link; a future post, an unknown slug and another tenant's post are 404", async () => {
    expect(await (await GET(get(A, "/"), params("/"))).text()).toContain('<a href="/blog">Blog</a>');
    expect((await GET(get(A, "/blog/coming-next-week"), params("/blog/coming-next-week"))).status).toBe(404);
    const unknown = await GET(get(A, "/blog/nope"), params("/blog/nope"));
    expect(unknown.status).toBe(404);
    expect(await unknown.text()).toContain('<a href="/">Back to the site</a>'); // #811
    expect((await GET(get(B, `/blog/${post.slug}`), params(`/blog/${post.slug}`))).status).toBe(404);
    expect(await (await GET(get(B, "/"), params("/"))).text()).not.toContain('href="/blog"');
  });

  it("with SOCIAL_POSTING_LIVE off, /blog is the ordinary 404 and no page has a Blog link", async () => {
    enabled = false;
    setBlogServeDepsForTests(deps());
    expect((await GET(get(A, "/blog"), params("/blog"))).status).toBe(404);
    expect((await GET(get(A, `/blog/${post.slug}`), params(`/blog/${post.slug}`))).status).toBe(404);
    expect(await (await GET(get(A, "/"), params("/"))).text()).not.toContain('href="/blog"');
    expect(await blogSitemapPaths(A, deps())).toEqual([]);
  });

  it("the sitemap paths are the list and each post showing today", async () => {
    expect(await blogSitemapPaths(A, deps())).toEqual(["/blog", `/blog/${post.slug}`]);
    expect(await blogSitemapPaths(B, deps())).toEqual([]);
  });
});

describe("the blog on a published host", () => {
  it("serves the pages noindex while the site is not indexable, and no sitemap", async () => {
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
    await overwriteSubscription(paidPlan(A));
    expect(await confirmReview(A, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
    expect(await publishSite(A, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
    const res = await GET(get(A, `/blog/${post.slug}`, true), params(`/blog/${post.slug}`));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await res.text()).toContain('<meta name="robots" content="noindex, nofollow">');
    expect((await GET(get(A, "/sitemap.xml", true), params("/sitemap.xml"))).status).toBe(404);
  });
});

describe("the blog through the published branch's per-site answers (issue #41 shape, #185)", () => {
  it("an outreach site's blog pages carry the take-down notice, noindex, like every other page of it", async () => {
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
    await saveProspect({ slug: A, facts: vandenbergFacts(), proof: { reviews: [] } as ProofFeed });
    expect((await GET(get(A, "/"), params("/"))).status).toBe(200);
    expect(await publishOutreach(A, "operator:op1", { live: true, now: () => AT })).toMatchObject({ ok: true });
    for (const path of ["/blog", `/blog/${post.slug}`]) {
      const res = await GET(get(A, path, true), params(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
      const html = await res.text();
      expect(html).toContain('<aside class="outreach-note"');
      expect(html).toContain(`/takedown/${A}"`);
      expect(html).toContain(OUTREACH_NOTICE_COPY.ask);
    }
    expect((await GET(get(A, "/sitemap.xml", true), params("/sitemap.xml"))).status).toBe(404);
  });

  it("takes the canonical origin the caller decides (a verified custom domain), for the canonical link and the BlogPosting url", async () => {
    const home = await (await GET(get(A, "/"), params("/"))).text();
    const r = await serveBlogPage(A, `/blog/${post.slug}`, home, deps(), "https://alpharoofing.example");
    expect(r?.kind).toBe("page");
    const html = r && r.kind === "page" ? r.html : "";
    expect(html).toContain(`<link rel="canonical" href="https://alpharoofing.example/blog/${post.slug}">`);
    expect(html).toContain(`"url":"https://alpharoofing.example/blog/${post.slug}"`);
  });
});

describe("the blog on a site Brendan approved for indexing (issue #41, #185)", () => {
  it("indexes the blog pages with the canonical on the served host, and lists them in the one sitemap", async () => {
    process.env.NORTHLIGHT_SUBSCRIPTIONS_DIR = join(dir, "subscriptions");
    process.env.NORTHLIGHT_PUBLISH_DIR = join(dir, "publish");
    process.env.NORTHLIGHT_INDEXING_DIR = join(dir, "indexing");
    await overwriteSubscription(paidPlan(A));
    expect(await confirmReview(A, { accountId: "acct_alpha", email: "owner@alpha.example" }, { now: () => AT })).toBe("recorded");
    expect(await publishSite(A, "owner:acct_alpha", { live: true, factsGate: async () => ({ kind: "off" }), pause: async () => null, now: () => AT })).toMatchObject({ ok: true });
    // Before approval: noindex, no canonical, and no sitemap.
    const before = await GET(get(A, `/blog/${post.slug}`, true), params(`/blog/${post.slug}`));
    expect(before.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(await before.text()).not.toContain('rel="canonical"');
    expect(await approveIndexing(A, "owner:acct_alpha", { now: () => AT })).toMatchObject({ ok: true });
    for (const path of ["/blog", `/blog/${post.slug}`]) {
      const res = await GET(get(A, path, true), params(path));
      expect(res.status).toBe(200);
      expect(res.headers.get("x-robots-tag")).toBe("index, follow");
      const html = await res.text();
      expect(html).not.toContain('name="robots"');
      expect(html).toContain(`<link rel="canonical" href="https://${hostOf(A)}${path}">`);
    }
    const sitemap = await GET(get(A, "/sitemap.xml", true), params("/sitemap.xml"));
    expect(sitemap.status).toBe(200);
    const xml = await sitemap.text();
    expect(xml).toContain(`<loc>https://${hostOf(A)}/blog</loc>`);
    expect(xml).toContain(`<loc>https://${hostOf(A)}/blog/${post.slug}</loc>`);
    expect(xml).not.toContain("coming-next-week");
  });
});

