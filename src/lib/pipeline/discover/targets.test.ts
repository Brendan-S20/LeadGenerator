import { describe, expect, it } from "vitest";
import { pageLinks, parseSitemap } from "./html";
import { classifyPath, linkTargets, sitemapChildren, sitemapTargets, TargetBook } from "./targets";

/**
 * Which paths DISCOVER treats as the obvious pages, and how it reads links and
 * sitemaps to find them. Pure functions over strings; no transport at all.
 */

describe("classifyPath: path-segment vocabulary, case and variant folded", () => {
  const cases: Array<[string, string | null]> = [
    ["/about", "about"],
    ["/About", "about"],
    ["/about/", "about"],
    ["/about-us", "about"],
    ["/About_Us/", "about"],
    ["/aboutus.html", "about"],
    ["/About-Us.html", "about"],
    ["/about.htm", "about"],
    ["/about.php", "about"],
    ["/About.aspx", "about"],
    ["/about-1", "about"],
    ["/about-kowalski-plumbing", "about"],
    ["/pages/about-us", "about"],
    ["/index.php/about", "about"],
    ["/en/about/", "about"],
    ["/our-story", "about"],
    ["/contact", "contact"],
    ["/Contact_Us/", "contact"],
    ["/contact-us.html", "contact"],
    ["/contactus", "contact"],
    ["/locations", "contact"],
    ["/get-in-touch", "contact"],
    ["/services", "services"],
    ["/Services/", "services"],
    ["/service", "services"],
    ["/our-services/", "services"],
    ["/our_services.html", "services"],
    ["/what-we-do", "services"],
    ["/service-area", "service_area"],
    ["/Service_Areas/", "service_area"],
    ["/areas-we-serve", "service_area"],
    ["/hours", "hours"],
    ["/Hours.html", "hours"],
    ["/hours-and-location", "hours"],
    ["/services/roof-repair", "service_child"],
    ["/services/roof-repair.html", "service_child"],
    ["/our-services/panel-upgrades/", "service_child"],
    ["/pages/services/drain-cleaning", "service_child"],
    // Not targets.
    ["/", null],
    ["/gallery", null],
    ["/blog/about-our-new-van", null],
    ["/news/contact-tracing", null],
    ["/services/roof-repair/photos", null],
    ["/price-list.pdf", null],
    ["/about.pdf", null],
    ["/contact.jpg", null],
    ["/sitemap.xml", null],
    ["/wp-content/uploads/about.png", null],
    ["/aboutface", null],
    ["/servicesx", null],
  ];
  for (const [path, kind] of cases) {
    it(`${path} is ${kind ?? "not a target"}`, () => {
      expect(classifyPath(path)).toBe(kind);
    });
  }
});

describe("pageLinks: nav structures versus body", () => {
  it("tags links inside nav, header, footer and nav-ish class, id or role as nav", () => {
    const html = `
      <header><a href="/a">A</a></header>
      <div class="main-menu"><ul><li><a href="/b">B</a></li></ul></div>
      <div id="primaryNav"><a href="/c">C</a></div>
      <div role="navigation"><a href="/d">D</a></div>
      <main><p><a href="/e">E</a></p><div class="card"><a href="/f">F</a></div></main>
      <footer><ul><li><a href="/g">G</a></li></ul></footer>
      <nav><a href="/h">H</a></nav>`;
    expect(pageLinks(html).map((l) => [l.href, l.inNav])).toEqual([
      ["/a", true],
      ["/b", true],
      ["/c", true],
      ["/d", true],
      ["/e", false],
      ["/f", false],
      ["/g", true],
      ["/h", true],
    ]);
  });

  it("reads a link whose `</a>` is missing, the `<li><a>` menu idiom", () => {
    const html = `<ul class="menu"><li><a href=/about>About</li><li><a href="/contact">Contact</li></ul><p><a href="/x">X</a></p>`;
    expect(pageLinks(html)).toEqual([
      { href: "/about", text: "About", inNav: true },
      { href: "/contact", text: "Contact", inNav: true },
      { href: "/x", text: "X", inNav: false },
    ]);
  });

  it("ignores links in comments and scripts, and a nav-ish void element opens no region", () => {
    const html = `<!-- <a href="/hidden">x</a> --><script>var s = '<a href="/js">x</a>';</script><img class="header-logo" src="/l.png"><p><a href="/body">B</a></p>`;
    expect(pageLinks(html)).toEqual([{ href: "/body", text: "B", inNav: false }]);
  });

  it("an unclosed footer runs to the end of the document", () => {
    expect(pageLinks(`<p><a href="/x">x</a></p><footer><a href="/y">y</a>`).map((l) => l.inNav)).toEqual([false, true]);
  });
});

describe("linkTargets: same site, kind ordered, nav first", () => {
  const scope = "acme-roofing.test";
  it("orders by kind, keeps the nav tag when a link also appears in the body, and drops query and fragment", () => {
    const html = `
      <main><a href="/services/gutters">Gutters</a><a href="/about-us">About</a></main>
      <nav><a href="https://www.acme-roofing.test/Contact_Us/?utm_source=nav#top">Contact</a><a href="/about-us">About</a></nav>
      <a href="https://other-business.test/about">Theirs</a>
      <a href="mailto:x@acme-roofing.test">Mail</a>
      <a href="/blog/about-us-and-our-dog">Post</a>`;
    const targets = linkTargets(html, "https://acme-roofing.test/", scope);
    expect(targets.map((t) => [t.url.toString(), t.kind, t.via])).toEqual([
      ["https://acme-roofing.test/about-us", "about", "nav"],
      ["https://www.acme-roofing.test/Contact_Us/", "contact", "nav"],
      ["https://acme-roofing.test/services/gutters", "service_child", "anchor"],
    ]);
  });
});

describe("sitemaps", () => {
  const scope = "acme-roofing.test";

  it("parses a urlset and an index, entity decoded, and calls anything else unknown", () => {
    expect(parseSitemap(`<?xml version="1.0"?><urlset><url><loc> https://acme-roofing.test/a?x=1&amp;y=2 </loc></url></urlset>`)).toEqual({
      kind: "urlset",
      locs: ["https://acme-roofing.test/a?x=1&y=2"],
    });
    expect(parseSitemap(`<sitemapindex><sitemap><loc><![CDATA[https://acme-roofing.test/s.xml]]></loc></sitemap></sitemapindex>`)).toEqual({
      kind: "index",
      locs: ["https://acme-roofing.test/s.xml"],
    });
    expect(parseSitemap("<html>404</html>")).toEqual({ kind: "unknown", locs: [] });
    expect(parseSitemap("")).toEqual({ kind: "unknown", locs: [] });
  });

  it("takes same-site target pages only, capped at six", () => {
    const locs = [
      "https://acme-roofing.test/",
      "https://acme-roofing.test/about/",
      "https://www.acme-roofing.test/contact-us/",
      "https://acme-roofing.test/blog/about-shingles/",
      "https://acme-roofing.test/brochure.pdf",
      "https://someone-else.test/services/",
      ...Array.from({ length: 10 }, (_, i) => `https://acme-roofing.test/services/s${i}/`),
    ];
    const xml = `<urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;
    const taken = sitemapTargets(xml, scope);
    expect(taken).toHaveLength(6);
    expect(taken.slice(0, 2).map((t) => [t.url.pathname, t.kind])).toEqual([
      ["/about/", "about"],
      ["/contact-us/", "contact"],
    ]);
    expect(taken.every((t) => t.via === "sitemap")).toBe(true);
    expect(sitemapTargets(xml.replace("urlset", "sitemapindex"), scope)).toEqual([]);
  });

  it("prefers a pages child of an index, same site, never a gzip", () => {
    const xml = `<sitemapindex>
      <sitemap><loc>https://acme-roofing.test/post-sitemap.xml</loc></sitemap>
      <sitemap><loc>https://acme-roofing.test/wp-sitemap-posts-page-1.xml</loc></sitemap>
      <sitemap><loc>https://cdn.test/page-sitemap.xml</loc></sitemap>
      <sitemap><loc>https://acme-roofing.test/pages.xml.gz</loc></sitemap>
    </sitemapindex>`;
    expect(sitemapChildren(xml, scope).map((u) => u.pathname)).toEqual(["/wp-sitemap-posts-page-1.xml", "/post-sitemap.xml"]);
  });
});

describe("TargetBook", () => {
  it("admits a page once and holds each kind to its cap", () => {
    const book = new TargetBook();
    const t = (path: string, kind: "about" | "hours") => ({ url: new URL(path, "https://a.test"), kind, via: "anchor" as const });
    expect(book.admit(t("/about", "about"))).toBe(true);
    expect(book.admit(t("/About/", "about"))).toBe(false);
    expect(book.admit(t("/about-us", "about"))).toBe(true);
    expect(book.admit(t("/our-story", "about"))).toBe(false);
    expect(book.admit(t("/hours", "hours"))).toBe(true);
    expect(book.admit(t("/store-hours", "hours"))).toBe(false);
  });
});
