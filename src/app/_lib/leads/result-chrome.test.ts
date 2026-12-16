import { describe, expect, it } from "vitest";
import { NOT_SENT_MARKER, notSentPageHtml, SENT_MARKER, sentPageHtml } from "./copy";
import { inSiteChrome, LEAD_RESULT_CSS } from "./result-chrome";

/**
 * The quote form's result pages in the business's own chrome. The renderer's
 * real output across every theme is covered in `src/lib/render/lead-form.test.ts`;
 * this pins the transplant and its fallbacks.
 */

const business = { name: "A&B <Roofing>", phone: "(616) 555-0100" };

const home = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Alpha Roofing | Home</title>
<meta name="description" content="Roofing.">
<meta name="robots" content="index, follow">
<link rel="canonical" href="https://alpha-roofing.customerready.app">
<meta property="og:type" content="website">
<meta property="og:title" content="Alpha Roofing | Home">
<meta property="og:description" content="Roofing.">
<meta property="og:url" content="https://alpha-roofing.customerready.app">
<style>body{}</style>
<script type="application/ld+json">{"@type":"RoofingContractor"}</script>
</head>
<body>
<header><nav aria-label="Main"><a href="/" aria-current="page">Home</a></nav></header>
<main id="main">
<section class="hero"><h1>Roofs</h1><form class="nl-lead"></form></section>
</main>
<aside class="ownerblock" aria-label="A note from CustomerReady"><p>Claim</p></aside>
<footer><p>Alpha Roofing</p></footer>
</body>
</html>`;

describe("inSiteChrome", () => {
  it("sets the page's title and main into the home's chrome, keeping its markers and words byte for byte", () => {
    const plain = sentPageHtml(business);
    const out = inSiteChrome(plain, home);
    const inner = /<main [^>]*>([\s\S]*)<\/main>/.exec(plain)![1]!;
    expect(out).toContain(`<article class="legal-doc nl-result" ${SENT_MARKER}><div class="wrap">${inner}</div></article>`);
    expect(out).toContain(/<title>[\s\S]*?<\/title>/.exec(plain)![0]);
    expect(out).not.toContain("Alpha Roofing | Home");
    expect(out).toContain("<header>");
    expect(out).toContain("<footer><p>Alpha Roofing</p></footer>");
    expect(out).not.toContain('class="hero"');
    expect(out).not.toContain("<form");
  });

  it("is noindex with no canonical, description, share tags, structured data, claim block or current nav item", () => {
    const out = inSiteChrome(notSentPageHtml(business), home);
    expect(out).toContain(NOT_SENT_MARKER);
    expect(out.match(/<meta name="robots"[^>]*>/g)).toEqual(['<meta name="robots" content="noindex, nofollow">']);
    for (const gone of ['rel="canonical"', 'name="description"', 'property="og:', "application/ld+json", "ownerblock", "aria-current"]) {
      expect(out, gone).not.toContain(gone);
    }
    expect(out).toContain(LEAD_RESULT_CSS);
  });

  it("falls back to the plain page with no home, or a home without the renderer's shape", () => {
    const plain = sentPageHtml(business);
    expect(inSiteChrome(plain, null)).toBe(plain);
    expect(inSiteChrome(plain, "<html><body>nothing</body></html>")).toBe(plain);
    expect(inSiteChrome(plain, home.replace('<main id="main">', "<main>"))).toBe(plain);
    expect(inSiteChrome(plain, home.replace("</head>", ""))).toBe(plain);
  });

  it("a $ in the page's title is not read as a replacement pattern", () => {
    const plain = sentPageHtml({ name: "$& Roofing", phone: null }).replace(/<title>[\s\S]*?<\/title>/, () => "<title>$& $1</title>");
    expect(inSiteChrome(plain, home)).toContain("<title>$& $1</title>");
  });
});
