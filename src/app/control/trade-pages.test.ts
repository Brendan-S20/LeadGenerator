import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { sitemapPaths } from "@/app/_lib/crawl";
import { TIERS } from "@/lib/providers/billing";
import { DISCLOSURE_GBP } from "@/lib/render/html";
import { HERO_BUTTON_START, heroPriceLine } from "./_components/landing-copy";
import { TradePage, saleLine, tradeMetadata } from "./_components/trade-page";
import { TRADE_PAGES, type TradeSlug } from "./_components/trade-pages-copy";
import { DOMAIN_IF_WE_REGISTER } from "@/lib/render/html";
import PlumbersPage, { generateMetadata as plumbersMeta } from "./websites-for-plumbers/page";
import RoofersPage, { generateMetadata as roofersMeta } from "./websites-for-roofers/page";
import HvacPage, { generateMetadata as hvacMeta } from "./websites-for-hvac/page";

const SALE_LINE = "Foundation is $149 a month and is for sale. Growth ($299) and Command ($549) are not for sale yet.";
const PARENT = Promise.resolve({
  openGraph: { images: [{ url: "https://customerready.app/og.png" }] },
  twitter: { card: "summary_large_image", images: ["https://customerready.app/og.png"] },
}) as never;

const ROUTES = [
  { slug: "plumbers", meta: plumbersMeta, Page: PlumbersPage, sample: "/samples/tessaloma-plumbing" },
  { slug: "roofers", meta: roofersMeta, Page: RoofersPage, sample: "/samples/cobbanridge-roofing" },
  { slug: "hvac", meta: hvacMeta, Page: HvacPage, sample: "/samples/halvernook-heating-cooling" },
] as const;

describe("trade pages", () => {
  it("the sale line reads from TIERS and is the approved wording", () => {
    expect(saleLine()).toBe(SALE_LINE);
    expect(TIERS.map((t) => [t.id, t.priceUsd, t.available])).toEqual([["foundation", 149, true], ["growth", 299, false], ["command", 549, false]]);
  });

  for (const { slug, meta, Page, sample } of ROUTES) {
    describe(`/websites-for-${slug}`, () => {
      const copy = TRADE_PAGES[slug as TradeSlug];
      const html = renderToStaticMarkup(createElement(Page));
      const text = html.replace(/<[^>]+>/g, "").replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

      it("title, description, canonical, og and twitter are its own", async () => {
        const m = await meta({}, PARENT);
        expect(m.title).toBe(copy.title);
        expect(m.description).toBe(copy.description);
        expect(m.alternates?.canonical).toBe(`https://customerready.app/websites-for-${slug}`);
        expect(m.alternates?.canonical).toBe(canonicalUrl(copy.path));
        expect((m.openGraph as { title: string; url: string }).title).toBe(copy.title);
        expect((m.openGraph as { url: string }).url).toBe(canonicalUrl(copy.path));
        expect((m.twitter as { title: string }).title).toBe(copy.title);
        expect(JSON.stringify(m)).not.toMatch(/noindex/i);
        expect((await tradeMetadata(slug as TradeSlug, PARENT)).robots).toBeUndefined();
      });

      it("says domain registration is not offered, once, and promises none", () => {
        expect(text.split(DOMAIN_IF_WE_REGISTER)).toHaveLength(2);
        expect(text).toContain(`${DOMAIN_IF_WE_REGISTER} If you bring your own domain, it stays where it is. We do not hold it.`);
        expect(text).not.toMatch(/register a domain for you|check that at the registrar/i);
        expect(text).not.toMatch(/product name for this trade|does not say every state|plumbing also requires/i);
        expect(text.includes("We ask whether you take emergency calls.")).toBe(slug === "plumbers");
      });

      it("one H1, the draft's", () => {
        expect(html.match(/<h1[ >]/g)).toHaveLength(1);
        expect(text).toContain(copy.h1);
      });

      it("asks under the H1 with the home hero's button and price line, and again at the foot", () => {
        expect(html).toContain(`</h1><p><a class="trade-cta" href="/start">${HERO_BUTTON_START}</a></p><p class="trade-price">${heroPriceLine(149)}</p>`);
        expect(html.match(/class="trade-cta" href="\/start"/g)).toHaveLength(2);
      });

      it("carries the exact sale line and 'Not for sale yet' in the table", () => {
        expect(text).toContain(SALE_LINE);
        expect(html.match(/Not for sale yet/g)).toHaveLength(2);
        expect(html).toContain("$149/mo");
      });

      it("states the Google disclosure exactly once, directly under the plan and price table", () => {
        expect(text.split(DISCLOSURE_GBP)).toHaveLength(2);
        expect(html).toContain(`</table></div><p class="np-disclosure trade-disclosure">`);
      });

      it("has no noindex, no internal draft text, no off-limits claims, relative links only", () => {
        expect(html).not.toMatch(/noindex/i);
        for (const internal of ["Claim check", "Working copy", "Primary term", "Checked against", "Status:"]) expect(text).not.toContain(internal);
        expect(html).not.toContain("https://customerready.app");
        expect(html).toContain('href="/start"');
        expect(html).toContain('href="/#pricing"');
        expect(html).toContain(`href="${sample}"`);
        expect(html).not.toMatch(/quote form|town page|city page/i);
      });
    });
  }

  it("each is in the sitemap with no flag, and has a distinct path", () => {
    const paths = sitemapPaths({ samples: false, privacy: false, terms: false });
    for (const { path } of Object.values(TRADE_PAGES)) expect(paths).toContain(path);
    expect(new Set(Object.values(TRADE_PAGES).map((c) => c.path)).size).toBe(3);
  });
});
