import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isGenerating, readFailure, readStoredSite } from "@/app/_lib/sites/store";
import { makeOpsFixture, writeProspect, writeSite, type OpsFixture } from "./testing";
import { loadOpsSitePage, opsSiteHref, rewriteInternalLinks } from "./site-view";

/**
 * The operator's stored-site view, loader side. The route's gate and headers
 * are tested at the route; this pins what may be served and that reading
 * never writes.
 */

const HOME = [
  "<!doctype html><html lang=\"en\"><head>",
  '<link rel="canonical" href="https://acme-roofing.northlight.site">',
  '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
  "</head><body>",
  '<a class="skip" href="#main">Skip to content</a>',
  '<a class="brand" href="/">Acme Roofing</a>',
  '<nav><a href="/" aria-current="page">Home</a><a href="/about">About</a><a href="/services">Services</a></nav>',
  '<a class="btn solid act-quote" href="/contact#quote"><span>Get a quote</span></a>',
  '<a href="tel:+15865550142">Call</a>',
  "<a href='/about?ref=footer'>About us</a>",
  '<a href="//cdn.example.test/x">Other host</a>',
  '<a href="/not-a-page">Not stored</a>',
  '<a data-href="/about">Not an href</a>',
  '<a href="https://app.northlight.io/claim/acme-roofing">Claim This Site</a>',
  "</body></html>",
].join("");

const PAGES = {
  "/": HOME,
  "/about": '<!doctype html><html><body><a href="/">Home</a><h1>About Acme Roofing</h1></body></html>',
  "/services": "<!doctype html><html><body>Services</body></html>",
  "/contact": "<!doctype html><html><body>Contact</body></html>",
};

describe("rewriteInternalLinks", () => {
  const out = rewriteInternalLinks(HOME, "acme-roofing", new Set(Object.keys(PAGES)));

  it("re-roots links to stored pages under the view, keeping fragment and query", () => {
    expect(out).toContain('<a class="brand" href="/ops/prospects/acme-roofing/site">');
    expect(out).toContain('<a href="/ops/prospects/acme-roofing/site" aria-current="page">Home</a>');
    expect(out).toContain('<a href="/ops/prospects/acme-roofing/site/about">About</a>');
    expect(out).toContain('<a href="/ops/prospects/acme-roofing/site/services">Services</a>');
    expect(out).toContain('href="/ops/prospects/acme-roofing/site/contact#quote"');
    expect(out).toContain("<a href='/ops/prospects/acme-roofing/site/about?ref=footer'>");
  });

  it("leaves every other byte as stored", () => {
    for (const untouched of [
      '<link rel="canonical" href="https://acme-roofing.northlight.site">',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter">',
      '<a class="skip" href="#main">',
      '<a href="tel:+15865550142">',
      '<a href="//cdn.example.test/x">',
      '<a href="/not-a-page">',
      '<a data-href="/about">',
      '<a href="https://app.northlight.io/claim/acme-roofing">',
    ]) {
      expect(out).toContain(untouched);
    }
    // Undo the rewrite and the document is byte-identical to what was stored.
    expect(out.replaceAll("/ops/prospects/acme-roofing/site", "").replaceAll('href=""', 'href="/"')).toBe(HOME);
  });

  it("maps home to the base with no trailing slash", () => {
    expect(opsSiteHref("acme-roofing", "/")).toBe("/ops/prospects/acme-roofing/site");
    expect(opsSiteHref("acme-roofing", "/about")).toBe("/ops/prospects/acme-roofing/site/about");
  });
});

describe("loadOpsSitePage", () => {
  let fixture: OpsFixture;

  beforeEach(() => {
    fixture = makeOpsFixture();
  });

  afterEach(() => {
    fixture.cleanup();
  });

  it("serves the home page and every other stored path, links re-rooted", async () => {
    await writeProspect(fixture.roots, "acme-roofing");
    await writeSite(fixture.roots, "acme-roofing", { pages: PAGES });

    const home = await loadOpsSitePage("acme-roofing", [], fixture.roots);
    expect(home.status).toBe("page");
    if (home.status !== "page") return;
    expect(home.path).toBe("/");
    expect(home.html).toContain('href="/ops/prospects/acme-roofing/site/about"');

    const about = await loadOpsSitePage("acme-roofing", ["about"], fixture.roots);
    expect(about.status).toBe("page");
    if (about.status !== "page") return;
    expect(about.html).toContain("About Acme Roofing");
    expect(about.html).toContain('<a href="/ops/prospects/acme-roofing/site">Home</a>');

    for (const path of Object.keys(PAGES)) {
      const segments = path === "/" ? [] : path.slice(1).split("/");
      expect((await loadOpsSitePage("acme-roofing", segments, fixture.roots)).status).toBe("page");
    }
  });

  it("reports a path the stored site does not have", async () => {
    await writeProspect(fixture.roots, "acme-roofing");
    await writeSite(fixture.roots, "acme-roofing", { pages: PAGES });
    expect(await loadOpsSitePage("acme-roofing", ["nope"], fixture.roots)).toEqual({
      status: "no_page",
      slug: "acme-roofing",
      path: "/nope",
    });
    expect((await loadOpsSitePage("acme-roofing", ["__proto__"], fixture.roots)).status).toBe("no_page");
  });

  it("reports no ready site and writes nothing: no site, no failure, no generating status", async () => {
    await writeProspect(fixture.roots, "waiting-roofing");
    const storeRoots = { prospectsRoot: fixture.roots.prospectsRoot, sitesRoot: fixture.roots.sitesRoot };

    expect(await loadOpsSitePage("waiting-roofing", [], fixture.roots)).toEqual({
      status: "no_site",
      slug: "waiting-roofing",
    });
    expect(await readStoredSite("waiting-roofing", storeRoots)).toBeNull();
    expect(await readFailure("waiting-roofing", storeRoots)).toBeNull();
    expect(await isGenerating("waiting-roofing", storeRoots)).toBe(false);
  });

  it("refuses a slug that is not a slug before any store read", async () => {
    for (const bad of ["..", "../etc", "Acme", "", "a/b", "-a"]) {
      expect(await loadOpsSitePage(bad, [], fixture.roots)).toEqual({ status: "invalid_slug" });
    }
  });
});
