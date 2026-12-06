import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import SamplesPage from "../samples/page";
import { StartBody } from "../start/start-body";
import PrivacyPage from "../privacy/page";
import TermsPage from "../terms/page";
import TakedownPage from "../takedown/[slug]/page";
import { SITE_CHROME_CSS } from "./site-chrome";

/*
 * Issue #441: a streamed page whose styles follow the header paints the header
 * unstyled on a slow load (the logo at 640px, both menus showing), then pulls
 * <main> up when the rules arrive: CLS up to 1.0 on /start. Every page's styles
 * must come before its <header>, as landing.tsx's already do.
 */
const PAGES: Array<[string, () => string]> = [
  ["/samples", () => renderToStaticMarkup(SamplesPage())],
  ["/start", () => renderToStaticMarkup(StartBody({ sent: false }))],
  ["/start?sent=1", () => renderToStaticMarkup(StartBody({ sent: true }))],
  ["/terms", () => renderToStaticMarkup(TermsPage())],
  ["/privacy", () => renderToStaticMarkup(PrivacyPage())],
];

// Issue #454: /takedown/<slug> (async page) was missed by #441.
const ASYNC_PAGES: Array<[string, string | undefined]> = [
  ["/takedown/example-roofing", undefined],
  ["/takedown/example-roofing?sent=1", "1"],
];

describe("control-page styles come before the header (#441)", () => {
  it.each(PAGES)("%s puts every <style> before <header>", (_path, render) => {
    const html = render();
    const header = html.indexOf('<header class="np-header"');
    expect(header).toBeGreaterThan(0);
    expect(html.indexOf(SITE_CHROME_CSS.slice(0, 40))).toBeGreaterThan(-1);
    expect(html.indexOf(SITE_CHROME_CSS.slice(0, 40))).toBeLessThan(header);
    expect(html.lastIndexOf("<style")).toBeLessThan(header);
  });

  it.each(ASYNC_PAGES)("%s puts every <style> before <header> (#454)", async (_path, sent) => {
    const page = await TakedownPage({ params: Promise.resolve({ slug: "example-roofing" }), searchParams: Promise.resolve({ sent }) });
    const html = renderToStaticMarkup(page);
    const header = html.indexOf('<header class="np-header"');
    expect(header).toBeGreaterThan(0);
    expect(html.indexOf(SITE_CHROME_CSS.slice(0, 40))).toBeLessThan(header);
    expect(html.lastIndexOf("<style")).toBeLessThan(header);
  });
});
