import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SAMPLE_LABEL } from "@/lib/schemas/sample";
import { buildSample, readySamples, samplePage, type BuiltSample } from "./build";
import { SAMPLE_BAR_HTML, sampleDocument, sampleDocumentProblems, sampleFormProblems, withSampleShareImage } from "./document";
import { LEAD_FORM_INERT_OPEN } from "@/lib/schemas/lead";
import { loadSampleFixture, SAMPLE_FIXTURES, TEST_SAMPLE_FIXTURES } from "@/lib/pipeline/fixture-samples";
import { sampleRegistry } from "./registry";
import { syntheticSample, vandenbergAsIs } from "./testing";

/**
 * docs/03, INV-10, ruling 2026-09-29 (sprint kk), SG1 to SG9, on the build and
 * the document. The route's headers and the flag are in `../route.test.ts`.
 * Not skippable.
 */

const CONTROL = "https://customerready.app";

function ready(b: BuiltSample): Extract<BuiltSample, { status: "ready" }> {
  if (b.status !== "ready") throw new Error(`refused: ${b.reasons.join("\n")}`);
  return b;
}

const built = ready(buildSample(syntheticSample(), CONTROL));
const docs = Object.entries(built.pages);

describe("SG9: every sample page", () => {
  it("builds every page of the plan, home first", () => {
    expect(docs.length).toBeGreaterThan(1);
    expect(docs[0]?.[0]).toBe("/");
  });

  it.each(docs)("%s: the SG4(a) bar is the first element in <body>, once, with the exact sentence", (_path, html) => {
    const body = /<body\b[^>]*>/.exec(html)!;
    expect(html.slice(body.index + body[0].length).trimStart().startsWith(SAMPLE_BAR_HTML)).toBe(true);
    expect(html.split(SAMPLE_BAR_HTML)).toHaveLength(2);
    expect(SAMPLE_BAR_HTML).toContain(`<p role="note">${SAMPLE_LABEL}</p>`);
    expect(SAMPLE_LABEL).toBe("Sample site. The business and everything about it are made up.");
    // Above the skip link and the site header.
    expect(html.indexOf(SAMPLE_BAR_HTML)).toBeLessThan(html.indexOf('class="skip"'));
    expect(html.indexOf(SAMPLE_BAR_HTML)).toBeLessThan(html.indexOf("<header"));
    // The theme's muted paragraph ink is not the bar's: the sentence inherits the bar's own ink.
    expect(html).toMatch(/\.sample-bar p\{[^}]*color:inherit/);
    // Not dismissible: no control inside it, and nothing hides it.
    expect(SAMPLE_BAR_HTML).not.toMatch(/<button|<a |<input|<details/);
    expect(html).not.toMatch(/\.sample-bar\{[^}]*display:none/);
  });

  it.each(docs)("%s: SG4(b) title, og:title and og:description begin \"Sample: \"", (_path, html) => {
    expect(html).toMatch(/<title>Sample: [^<]+<\/title>/);
    expect(html).toMatch(/<meta property="og:title" content="Sample: [^"]+">/);
    expect(html).toMatch(/<meta property="og:description" content="Sample: [^"]+">/);
    expect(html).toMatch(/<meta name="description" content="Sample: [^"]+">/);
  });

  it("issue #267: each served sample's pages carry its own shot as og:image, absolute on the product domain", () => {
    const served = readySamples();
    expect(served.length).toBe(3);
    for (const sample of served) {
      for (const [pagePath, built] of Object.entries(sample.pages)) {
        const html = withSampleShareImage(built, sample.slug, pagePath);
        expect(sampleDocumentProblems(html, sample.slug)).toEqual([]);
        expect(html).toContain(`<meta property="og:image" content="https://customerready.app/marketing/samples/${sample.slug}/laptop-1280.webp">`);
        // Issue #582: a shared sample link unfurls as a large card with alt text.
        expect(html.match(/<meta name="twitter:card" content="summary_large_image">/g)).toHaveLength(1);
        expect(html).toContain('<meta property="og:image:type" content="image/webp">');
        expect(html).toMatch(/<meta property="og:image:alt" content="Sample site for a made-up [a-z ]+ business">/);
        // Issue #591: each page names its own address on the product host, once, and never the tenant's.
        const own = `https://customerready.app/samples/${sample.slug}${pagePath === "/" ? "" : pagePath}`;
        expect(html.match(/<meta property="og:url" content="[^"]*">/g)).toEqual([`<meta property="og:url" content="${own}">`]);
        expect(html.match(/<meta property="og:type" content="website">/g)).toHaveLength(1);
        expect(html).not.toMatch(/rel="canonical"/);
      }
    }
  });

  it.each(docs)("%s: SG5 noindex meta, no structured data, no canonical", (_path, html) => {
    expect(html.match(/<meta name="robots" content="noindex, nofollow">/g)).toHaveLength(1);
    expect(html).not.toMatch(/ld\+json/i);
    expect(html).not.toContain("schema.org");
    expect(html).not.toMatch(/rel="canonical"/);
  });

  it.each(docs)("%s: SG6 no form but the inert sample form, no claim link, no owner block, no preview banner, no link out", (_path, html) => {
    expect(sampleFormProblems(html)).toEqual([]);
    expect(html.replace(/<style\b[\s\S]*?<\/style>/gi, "")).not.toMatch(/\saction=|\/_lead\b|data-nl-lead="live"/);
    expect(html).not.toMatch(/\/claim\b/);
    expect(html).not.toContain("Claim This Site");
    expect(html).not.toContain("CustomerReady Preview");
    expect(html).not.toMatch(/\shref=["']https?:/i);
    expect(html).not.toMatch(/\ssrc=["']https?:/i);
    expect(sampleDocumentProblems(html, built.slug)).toEqual([]);
  });

  it.each(docs)("%s: SG7 no review-shaped content and no stock", (_path, html) => {
    expect(html).not.toMatch(/class="[^"]*\breview-card\b/);
    expect(html).not.toMatch(/aria-label="[0-5](\.\d)? (out of 5 )?stars?"/i);
    expect(html).not.toContain("/_media/");
  });

  it.each(docs)("%s: internal links stay under /samples/<slug>", (_path, html) => {
    for (const m of html.matchAll(/\shref="(\/[^"]*)"/g)) {
      const href = m[1] as string;
      if (href.startsWith("/_fonts/") || href.startsWith("/_icon/")) continue;
      expect(href.startsWith(`/samples/${built.slug}`), href).toBe(true);
    }
    expect(html).toContain(`href="/samples/${built.slug}/contact"`);
  });

  it("the sample's own contact values are SG3 values", () => {
    const all = docs.map(([, h]) => h).join("\n");
    for (const m of all.matchAll(/tel:\+1(\d{10})/g)) expect(m[1]!.slice(3, 7), m[0]).toBe("5550");
    for (const m of all.matchAll(/#(\S+?)</g)) if (/^\d{6,}$/.test(m[1]!)) throw new Error(`a real-shaped number: ${m[1]}`);
  });
});

describe("SG1 and SG3: what never builds", () => {
  it("a fixture without sample: true is refused", () => {
    const b = buildSample(vandenbergAsIs(), CONTROL);
    expect(b.status).toBe("refused");
    if (b.status === "refused") expect(b.reasons.join("\n")).toMatch(/sample: true/);
  });

  it("a sample with a real-shaped phone, a real-shaped licence or a certification is refused", () => {
    const base = syntheticSample();
    const facts = base.facts as Record<string, unknown>;
    for (const bad of [
      { phone: "(313) 555-0200" },
      { phone: "(616) 555-0142" },
      { licenses: [{ kind: "Michigan Residential Builder", number: "1234567890" }] },
      { certifications: ["Anything at all"] },
      { email: "office@kettlebrook.com" },
    ]) {
      const b = buildSample({ ...base, facts: { ...facts, ...bad } }, CONTROL);
      expect(b.status, JSON.stringify(bad)).toBe("refused");
    }
  });

  it("a sample whose pages fail the QA gate is refused, with the gate's findings", () => {
    const base = syntheticSample();
    const b = buildSample({ ...base, facts: { ...(base.facts as object), phone: "(313) 555-0199" } }, CONTROL);
    expect(b.status).toBe("refused");
    if (b.status === "refused") expect(b.reasons.join("\n")).toMatch(/contact-mismatch/);
  });

  it("a sample carrying review content is refused (SG7)", () => {
    const base = syntheticSample();
    const proof = {
      reviews: [{ author: "A. Person", rating: 5, body: "Good roof.", date: "2026-01-01", provenance: "invented_composite" }],
      averageRating: 5,
      reviewCount: 1,
      aggregateProvenance: "invented_composite",
    };
    const b = buildSample({ ...base, proof }, CONTROL);
    expect(b.status).toBe("refused");
  });

  it("a missing recorded page or a bad slug is refused", () => {
    const base = syntheticSample();
    expect(buildSample({ ...base, pages: base.pages.slice(1) }, CONTROL).status).toBe("refused");
    expect(buildSample({ ...base, slug: "../etc" }, CONTROL).status).toBe("refused");
  });

  it("the served lookups return only ready samples, and only their own pages", () => {
    const registry = [syntheticSample("one-roofing"), vandenbergAsIs()];
    expect(readySamples(registry).map((s) => s.slug)).toEqual(["one-roofing"]);
    expect(samplePage("one-roofing", "/", registry)).toContain(SAMPLE_BAR_HTML);
    expect(samplePage("vandenberg-roofing", "/", registry)).toBeNull();
    expect(samplePage("one-roofing", "/nope", registry)).toBeNull();
    expect(samplePage("one-roofing", "constructor", registry)).toBeNull();
    expect(samplePage("one-roofing", "__proto__", registry)).toBeNull();
  });
});

describe("the document checks fail closed", () => {
  const html = built.pages["/"] as string;
  const slug = built.slug;
  it.each([
    ["a form", html.replace("</main>", '<form action="/x"><button>Send</button></form></main>')],
    ["a second, ordinary form beside the inert one", html.replace("</main>", '<form method="post"><button>Send</button></form></main>')],
    ["a claim link", html.replace("</main>", '<a href="https://customerready.app/claim/x">Claim</a></main>')],
    ["a third-party link", html.replace("</main>", '<a href="https://www.google.com/maps">Map</a></main>')],
    ["a phone link outside the fictional block", html.replace("</main>", '<a href="tel:+13135550200">Call</a></main>')],
    ["a real mailbox", html.replace("</main>", '<a href="mailto:owner@gmail.com">Mail</a></main>')],
    ["JSON-LD", html.replace("</head>", '<script type="application/ld+json">{}</script></head>')],
    ["a canonical", html.replace("</head>", '<link rel="canonical" href="/samples/x"></head>')],
    ["no bar", html.replace(SAMPLE_BAR_HTML, "")],
    ["a bar that is not first", html.replace(SAMPLE_BAR_HTML, "").replace("</main>", `${SAMPLE_BAR_HTML}</main>`)],
    ["a title without the prefix", html.replace(/<title>Sample: /, "<title>")],
    ["no robots meta", html.replace('<meta name="robots" content="noindex, nofollow">', "")],
  ])("refuses %s", (_what, doc) => {
    expect(sampleDocumentProblems(doc, slug).length).toBeGreaterThan(0);
  });

  it("the transform is idempotent on the title prefix", () => {
    const again = sampleDocument(html, { slug, pagePaths: new Set(Object.keys(built.pages)) });
    expect(again).not.toContain("Sample: Sample: ");
  });
});

/**
 * The registry and the fixture directory cannot drift. The registry is the
 * pipeline's `SAMPLE_FIXTURES`; this pins that list to the directories whose
 * facts carry the flag and whose plan is recorded, and that every one of
 * them builds, gates and passes the document checks.
 */
describe("the registry matches the recorded sample fixtures", () => {
  const root = join(process.cwd(), "src/lib/pipeline/__fixtures__");
  const recorded = readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((name) => {
      const facts = join(root, name, "facts.json");
      if (!existsSync(facts)) return false;
      const isSample = (JSON.parse(readFileSync(facts, "utf8")) as { sample?: unknown }).sample === true;
      return isSample && existsSync(join(root, name, "plan.json"));
    })
    .sort();

  it("the registry is SAMPLE_FIXTURES, and every recorded sample fixture is in it or is a test sample, nothing else", () => {
    const slugs = sampleRegistry().map((e) => e.slug);
    expect(slugs).toEqual(SAMPLE_FIXTURES.map((s) => s.slug));
    const tests = TEST_SAMPLE_FIXTURES.map((s) => s.slug as string);
    expect([...slugs].sort()).toEqual(recorded.filter((r) => !tests.includes(r)));
    expect(recorded.filter((r) => tests.includes(r))).toEqual([...tests].sort());
  });

  it("issue #43: no test sample can be served, even handed to the build directly", () => {
    for (const { slug } of TEST_SAMPLE_FIXTURES) {
      expect(sampleRegistry().some((e) => e.slug === slug), slug).toBe(false);
      expect(samplePage(slug, "/"), slug).toBeNull();
      const f = loadSampleFixture(slug);
      const b = buildSample({ slug, trade: f.trade, facts: f.facts, plan: f.plan, pages: f.pages, ...(f.proof ? { proof: f.proof } : {}) }, CONTROL);
      expect(b.status, slug).toBe("refused");
      if (b.status === "refused") expect(b.reasons.join("\n"), slug).toMatch(/test sample fixture/);
    }
  });

  it("issue #43: a served sample with a founding year or a job count is refused", () => {
    const base = syntheticSample();
    for (const extra of [{ yearFounded: 2014 }, { jobsCompleted: 3106 }]) {
      const b = buildSample({ ...base, facts: { ...(base.facts as object), ...extra } }, CONTROL);
      expect(b.status, JSON.stringify(extra)).toBe("refused");
    }
  });

  it("every registered entry loaded through the pipeline's loader, with its trade", () => {
    for (const entry of sampleRegistry()) {
      expect(entry.loadError, entry.slug).toBeUndefined();
      expect(entry.trade, entry.slug).toMatch(/^[a-z][a-z ]*$/);
      expect(entry.pages.length, entry.slug).toBeGreaterThan(0);
    }
  });

  it("every registered sample builds and passes, so the gallery never silently drops one", () => {
    for (const entry of sampleRegistry()) {
      const b = buildSample(entry, CONTROL);
      expect(b.status === "refused" ? b.reasons : [], entry.slug).toEqual([]);
    }
  });

  it("a fixture the pipeline's loader refused is refused by name, not built", () => {
    const b = buildSample({ slug: "wendlecote-plumbing", trade: "plumbing", facts: null, plan: null, pages: [], loadError: "boom" }, CONTROL);
    expect(b.status).toBe("refused");
    if (b.status === "refused") expect(b.reasons.join("")).toContain("boom");
  });
});

/**
 * Issue #43: every page of the three demo samples, as the route serves them.
 * Hunter sends these to prospects, so each page is checked here and not only
 * the synthetic one.
 */
describe.each(SAMPLE_FIXTURES.map((s) => [s.slug] as const))("issue #43 demo %s", (slug) => {
  const entry = sampleRegistry().find((e) => e.slug === slug)!;
  const sample = ready(buildSample(entry, CONTROL));
  const pages = Object.entries(sample.pages);
  const SAMPLE_REVIEWS =
    "<p><strong>Reviews go here.</strong> This business is made up, so it has no reviews. On a real business's site, its reviews show here, each labeled by where it came from.</p>";

  it("builds every planned page, home first", () => {
    expect(pages.length).toBeGreaterThanOrEqual(4);
    expect(pages[0]?.[0]).toBe("/");
  });

  it.each(pages)("%s: bar first, Sample: prefixes, noindex, no canonical, no JSON-LD, inert forms, no link out", (_path, html) => {
    expect(sampleDocumentProblems(html, slug)).toEqual([]);
    const body = /<body\b[^>]*>/.exec(html)!;
    expect(html.slice(body.index + body[0].length).trimStart().startsWith(SAMPLE_BAR_HTML)).toBe(true);
    expect(html).toMatch(/<title>Sample: /);
    expect(html).toMatch(/<meta property="og:title" content="Sample: /);
    expect(html).toMatch(/<meta property="og:description" content="Sample: /);
    expect(html).toContain('<meta name="robots" content="noindex, nofollow">');
    expect(html).not.toMatch(/rel="canonical"|ld\+json|schema\.org/i);
    expect(sampleFormProblems(html)).toEqual([]);
    const forms = (html.replace(/<style\b[\s\S]*?<\/style>/gi, "").match(/<form\b/g) ?? []).length;
    expect(html.split("This is a sample. Nothing you type here is sent.").length - 1).toBe(forms);
    expect(html).not.toMatch(/\/claim\b|checkout|\/photos?\/|\/_lead\b/i);
    expect(html).not.toMatch(/\s(?:href|src)=["']https?:/i);
  });

  it.each(pages)("%s: no review content, no star, no text link; the call bar rings the sample's own line (#196)", (_path, html) => {
    expect(html).not.toContain("★");
    expect(html).not.toMatch(/class="(?:review|stars|rev-summary)"/);
    expect(html).toMatch(/<div class="callbar"><a href="tel:\+1\d{3}55501\d{2}">/);
    expect(html).not.toMatch(/href="sms:/);
    expect(html).not.toContain("Nothing here yet.");
  });

  it("the home page carries the sample reviews placeholder in the dashed plate", () => {
    const home = sample.pages["/"]!;
    expect(home).toContain(`<div class="review-empty">`);
    expect(home).toContain(SAMPLE_REVIEWS);
  });
});

describe("SG6 with ADR-0028: the inert sample form, and nothing else", () => {
  const SENTENCE = "This is a sample. Nothing you type here is sent.";
  const form = (inner: string, open = LEAD_FORM_INERT_OPEN) =>
    `${open}<div class="nl-hp" aria-hidden="true"><input type="text" name="website" tabindex="-1" autocomplete="off"></div><div class="nl-field"><label for="f">Name</label><input id="f" name="name"></div>${inner}<button type="submit" class="nl-send">Send Request</button></fieldset></form>`;
  const consent = `<p class="nl-consent" data-nl-lead-consent>${SENTENCE}</p>`;

  it("accepts exactly the inert sample form, whatever the stylesheet names", () => {
    expect(sampleFormProblems(`<main>${form(consent)}</main>`)).toEqual([]);
    expect(sampleFormProblems(`<style>.nl-lead[data-nl-lead="live"] .nl-inert{display:none}</style><main>${form(consent)}</main>`)).toEqual([]);
    expect(sampleFormProblems("<main>no form</main>")).toEqual([]);
  });

  it.each([
    ["a live opening", form(consent, LEAD_FORM_INERT_OPEN.replace('data-nl-lead="inert"><fieldset disabled>', 'action="/_lead" data-nl-lead="live"><fieldset>'))],
    ["an enabled fieldset", form(consent, LEAD_FORM_INERT_OPEN.replace("<fieldset disabled>", "<fieldset>"))],
    ["the customer consent line and notice link instead of SG6", form('<p class="nl-consent" data-nl-lead-consent>By sending this, you let X call you. <a href="/_lead/privacy">Privacy notice</a></p>')],
    ["no SG6 sentence", form("")],
    ["a formaction on the button", form(consent).replace('<button type="submit"', '<button type="submit" formaction="/x"')],
    ["a link inside the form", form(`${consent}<a href="/samples/x">x</a>`)],
    ["an unclosed form", form(consent).replace("</fieldset></form>", "")],
    ["a script inside the form", form(`${consent}<script>1</script>`)],
  ])("refuses %s", (_what, f) => {
    expect(sampleFormProblems(`<main>${f}</main>`).length).toBeGreaterThan(0);
  });
});
