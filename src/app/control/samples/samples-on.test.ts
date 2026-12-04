import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { SAMPLE_LABEL } from "@/lib/schemas/sample";
import { TENANT_SITE_CSP } from "@/app/site/csp";
import { SAMPLES_INTRO_V5 } from "../_components/landing-copy";
import { SAMPLE_BAR_HTML, sampleFormProblems } from "./_lib/document";

/**
 * The routes as they will serve once the office turns the flag on (SG9). The
 * flag and the registry are mocked; the build, the gate and the document
 * checks are the real ones.
 */
vi.mock("../_components/launch-flags", async (orig) => ({
  // The kk10 flags and contactInbox keep their committed values (off).
  ...(await orig<typeof import("../_components/launch-flags")>()),
  SAMPLES_GALLERY_APPROVED: true,
  PRIVACY_PAGE_APPROVED: false,
  TERMS_PAGE_APPROVED: false,
}));
vi.mock("./_lib/registry", async () => {
  const t = await import("./_lib/testing");
  const entries = [t.syntheticSample("test-sample-roofing"), t.vandenbergAsIs()];
  return { sampleRegistry: () => entries };
});

async function get(slug: string, path?: string[]) {
  const { GET } = await import("./[slug]/[[...path]]/route");
  return GET(new Request(`https://customerready.app/samples/${slug}`), {
    params: Promise.resolve({ slug, ...(path ? { path } : {}) }),
  });
}

describe("/samples/<slug>, SG5 and SG9", () => {
  it("generates static params for every page of every ready sample, and nothing else", async () => {
    const { generateStaticParams, dynamicParams } = await import("./[slug]/[[...path]]/route");
    expect(dynamicParams).toBe(false);
    const params = generateStaticParams();
    expect(params).toContainEqual({ slug: "test-sample-roofing", path: [] });
    expect(params).toContainEqual({ slug: "test-sample-roofing", path: ["contact"] });
    expect(params.some((p) => p.slug === "vandenberg-roofing")).toBe(false);
  });

  it("serves a ready sample's home with the noindex header, the tenant CSP and the bar first", async () => {
    const res = await get("test-sample-roofing");
    expect(res.status).toBe(200);
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("content-security-policy")).toBe(TENANT_SITE_CSP);
    const html = await res.text();
    expect(html).toMatch(/<body\b[^>]*>\s*<section class="sample-bar" aria-label="Sample site notice"><p role="note">/);
    expect(html).toContain(SAMPLE_BAR_HTML);
    expect(html).toMatch(/<title>Sample: /);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/ld\+json/);
    // SG6 with ADR-0028: no form but the inert sample form (no action, disabled, SG6's sentence).
    expect(sampleFormProblems(html)).toEqual([]);
    expect(html).not.toMatch(/\/claim\b/);
  });

  it("serves an interior page by its path", async () => {
    const res = await get("test-sample-roofing", ["contact"]);
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(SAMPLE_BAR_HTML);
  });

  it("refuses a non-sample fixture, an unknown slug, an unknown page and a bad segment, all the same 404 with noindex", async () => {
    for (const [slug, path] of [
      ["vandenberg-roofing", undefined],
      ["nope", undefined],
      ["test-sample-roofing", ["nope"]],
      ["test-sample-roofing", ["..", "etc"]],
      ["Test-Sample-Roofing", undefined],
    ] as const) {
      const res = await get(slug, path ? [...path] : undefined);
      expect(res.status, `${slug} ${path}`).toBe(404);
      expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    }
  });
});

describe("/samples, the gallery, SG4(c) and SG8", () => {
  async function gallery(): Promise<string> {
    const { default: SamplesPage } = await import("./page");
    return renderToStaticMarkup(SamplesPage()).replace(/&#x27;/g, "'");
  }

  it("lists only ready samples, each card with the label sentence as visible text and a link to its sample", async () => {
    const html = await gallery();
    expect(html.match(/<li class="np-card sample-card"/g)).toHaveLength(1);
    expect(html).toContain('data-sample="test-sample-roofing"');
    expect(html).not.toContain('data-sample="vandenberg-roofing"');
    expect(html).toContain(`<p class="sample-label">${SAMPLE_LABEL}</p>`);
    expect(html).toContain('href="/samples/test-sample-roofing"');
    expect(html).toContain("Plumbing");
  });

  it("uses the approved V5-S1 intro, not the 12.4 line G3 found untrue", async () => {
    const html = await gallery();
    expect(html).toContain(SAMPLES_INTRO_V5);
    expect(html).not.toContain("We built each site the way we build a real one");
  });

  it("draws no thumbnail for a slug SAMPLE_SHOTS does not list, and SG4(c)'s alt text once a shot is listed", async () => {
    expect(await gallery()).not.toContain('class="sample-thumb"');
    const shots = await import("../_components/sample-shots");
    expect(shots.thumbnailAlt("plumbing")).toBe("Sample site for a made-up plumbing business");
    expect(shots.thumbnailAlt("roofing")).toBe("Sample site for a made-up roofing business");
    expect(shots.thumbnailAlt("heating and cooling")).toBe("Sample site for a made-up heating and cooling business");
    vi.resetModules();
    vi.doMock("../_components/sample-shots", async (orig) => ({
      ...(await orig<typeof import("../_components/sample-shots")>()),
      SAMPLE_SHOTS: [
        {
          slug: "test-sample-roofing",
          trade: "plumbing",
          name: "x",
          laptop: { w640: "/marketing/samples/t-640.webp", w1280: "/marketing/samples/t.webp" },
          phone: { w240: "/marketing/samples/t-p-240.webp", w390: "/marketing/samples/t-p.webp" },
        },
      ],
    }));
    const { default: Page } = await import("./page");
    const html = renderToStaticMarkup(Page());
    vi.doUnmock("../_components/sample-shots");
    expect(html).toContain('alt="Sample site for a made-up plumbing business"');
    expect(html).toContain(`<p class="sample-label">${SAMPLE_LABEL}</p>`);
  });

  it("calls no sample a customer, client, launch, result or case study, and quotes nobody (SG8)", async () => {
    const text = (await gallery()).replace(/<style>[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ");
    expect(text).not.toMatch(/\b(customers?|clients?|launch(ed|es)?|results?|case stud(y|ies)|sites built|finished|live|real customer)\b/i);
    expect(text).not.toMatch(/[“"][^”"]+[”"]/);
  });

  it("carries no structured data and no noindex of its own: the gallery may be indexed (SG5)", async () => {
    const html = await gallery();
    expect(html).not.toMatch(/ld\+json/);
    expect(html).not.toMatch(/noindex/);
  });
});
