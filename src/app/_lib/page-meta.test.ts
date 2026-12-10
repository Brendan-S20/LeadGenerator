import { describe, expect, it } from "vitest";
import type { Metadata, ResolvedMetadata, ResolvingMetadata } from "next";
import {
  ACCOUNT_DESCRIPTION,
  ACCOUNT_TITLE,
  HOME_DESCRIPTION,
  HOME_TITLE,
  PRIVACY_DESCRIPTION,
  SAMPLES_DESCRIPTION,
  TERMS_DESCRIPTION,
  canonicalUrl,
  homeJsonLd,
  jsonLdString,
  plansJsonLd,
} from "./page-meta";
import { generateMetadata as homeMetadata } from "../control/page";
import { generateMetadata as accountMetadata } from "../control/account/page";
import { generateMetadata as privacyMetadata } from "../control/privacy/page";
import { generateMetadata as termsMetadata } from "../control/terms/page";
import { generateMetadata as samplesMetadata } from "../control/samples/page";
import { metadata as rootMetadata } from "../layout";
import { TIERS, tierById } from "@/lib/providers/billing";

/** Issue #60: each public control page has its own title, description and canonical URL. */
describe("public page metadata (issue #60)", () => {
  it("pins the titles and descriptions word for word, with no em or en dash", () => {
    expect(HOME_TITLE).toBe("CustomerReady | Websites for local businesses");
    expect(ACCOUNT_TITLE).toBe("Your account | CustomerReady");
    expect(PRIVACY_DESCRIPTION).toBe(
      "What CustomerReady collects when you use our site, why we keep it, how long we keep it, and what you can ask us to do.",
    );
    expect(TERMS_DESCRIPTION).toBe("The terms for a CustomerReady plan: what you get, price and billing, what is yours, and canceling.");
    expect(SAMPLES_DESCRIPTION).toBe(
      "Sample sites for made-up trade businesses. Each passed the same checks a site must pass before its owner sees it.",
    );
    for (const line of [HOME_TITLE, ACCOUNT_TITLE, PRIVACY_DESCRIPTION, TERMS_DESCRIPTION, SAMPLES_DESCRIPTION]) {
      for (const code of [0x2013, 0x2014]) expect(line).not.toContain(String.fromCharCode(code));
      expect(line).not.toMatch(/coming soon/i);
    }
  });

  it("builds canonical URLs on the product domain only", () => {
    expect(canonicalUrl("/")).toBe("https://customerready.app");
    expect(canonicalUrl("/terms")).toBe("https://customerready.app/terms");
    expect(() => canonicalUrl("terms")).toThrow();
  });

  it("gives privacy, terms and samples their own title, description, canonical and og tags", async () => {
    const cases: [(p: unknown, r: ResolvingMetadata) => Promise<Metadata>, string, string, string][] = [
      [privacyMetadata, "Privacy | CustomerReady", PRIVACY_DESCRIPTION, "/privacy"],
      [termsMetadata, "Terms | CustomerReady", TERMS_DESCRIPTION, "/terms"],
      [samplesMetadata, "Sample sites | CustomerReady", SAMPLES_DESCRIPTION, "/samples"],
    ];
    const images = [{ url: "https://customerready.app/opengraph-image?x" }];
    const twitterImages = [{ url: "https://customerready.app/opengraph-image?x" }];
    const parent = Promise.resolve({
      openGraph: { images },
      twitter: { card: "summary_large_image", title: { absolute: HOME_TITLE }, description: HOME_DESCRIPTION, images: twitterImages },
    } as unknown as ResolvedMetadata) as ResolvingMetadata;
    for (const [gen, title, description, path] of cases) {
      const meta = await gen(undefined, parent);
      expect(meta.title, path).toBe(title);
      expect(meta.description, path).toBe(description);
      expect(meta.alternates?.canonical, path).toBe(canonicalUrl(path));
      // Issue #267: own og:title, not the home page's; share image carried over.
      expect(meta.openGraph, path).toEqual({ type: "website", title, description, images, url: canonicalUrl(path) });
      // Issue #376: own X card text, not the home page's; card type and image carried over.
      expect(meta.twitter, path).toEqual({ card: "summary_large_image", title, description, images: twitterImages });
      expect(title).not.toBe(HOME_TITLE);
    }
  });

  it("issue #556: /account has its own approved description and og:title, noindex, and no canonical or og:url", async () => {
    expect(ACCOUNT_DESCRIPTION).toBe("Sign in to your CustomerReady account.");
    const images = [{ url: "https://customerready.app/opengraph-image?x" }];
    const parent = Promise.resolve({
      openGraph: { title: { absolute: HOME_TITLE }, description: HOME_DESCRIPTION, images },
      twitter: { card: "summary_large_image", title: { absolute: HOME_TITLE }, description: HOME_DESCRIPTION, images },
    } as unknown as ResolvedMetadata) as ResolvingMetadata;
    const meta = await accountMetadata(undefined, parent);
    expect(meta.title).toBe(ACCOUNT_TITLE);
    expect(meta.description).toBe(ACCOUNT_DESCRIPTION);
    expect(meta.robots).toEqual({ index: false, follow: false });
    expect(meta.alternates).toBeUndefined();
    expect(meta.openGraph).toEqual({ title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION, images });
    expect(meta.twitter).toEqual({ card: "summary_large_image", title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION, images });
    for (const code of [0x2013, 0x2014]) expect(ACCOUNT_DESCRIPTION).not.toContain(String.fromCharCode(code));
  });

  it("sets the home canonical and og:url, keeping the parent's share image, title and description", async () => {
    const images = [{ url: new URL("https://customerready.app/opengraph-image?abc"), width: 1200, height: 630 }];
    const parent = Promise.resolve({
      openGraph: { title: { absolute: HOME_TITLE, template: null }, description: "the description", images },
    } as unknown as ResolvedMetadata) as ResolvingMetadata;
    const meta = await homeMetadata(undefined, parent);
    expect(meta.alternates?.canonical).toBe("https://customerready.app");
    expect(meta.openGraph).toEqual({ type: "website", title: HOME_TITLE, description: "the description", images, url: "https://customerready.app" });
  });

  it("issue #139: the root description, og and twitter carry the offer, never the waitlist, in every state", () => {
    expect(HOME_DESCRIPTION).toBe("Websites for local businesses anywhere in the US. Foundation is $149 a month, month to month.");
    expect(HOME_DESCRIPTION).toContain(`$${tierById("foundation").priceUsd} a month`);
    const og = rootMetadata.openGraph as { description?: string } | undefined;
    const twitter = rootMetadata.twitter as { description?: string } | undefined;
    // `/` sets no description of its own, so these three are what it serves.
    for (const description of [rootMetadata.description, og?.description, twitter?.description]) {
      expect(description).toBe(HOME_DESCRIPTION);
      expect(description).not.toMatch(/waitlist|is building|coming soon|when we open/i);
      for (const code of [0x2013, 0x2014]) expect(description).not.toContain(String.fromCharCode(code));
    }
  });

  it("issue #267: JSON-LD for the home page reads its prices from the tiers", () => {
    const [org, site] = homeJsonLd();
    expect(org).toMatchObject({ "@type": "Organization", name: "CustomerReady", url: "https://customerready.app" });
    expect(site).toMatchObject({ "@type": "WebSite", url: "https://customerready.app" });
    const plans = plansJsonLd();
    expect(plans.map((p) => (p.offers as { price: string }).price)).toEqual(TIERS.filter((t) => t.available).map((t) => t.priceUsd.toFixed(2)));
    expect(plans.map((p) => p.name)).toEqual(["CustomerReady Foundation", "CustomerReady Growth", "CustomerReady Command"]);
    // #274: each plan is complete and links to its own plan card; Organization has a logo.
    expect(org).toMatchObject({ logo: "https://customerready.app/brand/customerready-logo.png" });
    for (const p of plans) {
      expect(typeof p.description).toBe("string");
      expect(p.image).toMatch(/^https:\/\/customerready\.app\/brand\/.+\.png$/);
    }
    expect(plans.map((p) => (p.offers as { url: string }).url)).toEqual([
      "https://customerready.app/#plan-foundation",
      "https://customerready.app/#plan-growth",
      "https://customerready.app/#plan-command",
    ]);
    // #402: plans are subscription services, so no merchant-listing or rating fields are invented.
    expect(plans.map((p) => (p.offers as { price: string }).price)).toEqual(["149.00", "299.00", "549.00"]);
    for (const p of plans) {
      expect(p["@type"]).toBe("Service");
      expect(p.brand).toEqual({ "@type": "Brand", name: "CustomerReady" });
      expect(p.provider).toEqual({ "@id": "https://customerready.app/#organization" });
      const json = JSON.stringify(p);
      for (const field of ["aggregateRating", "review", "hasMerchantReturnPolicy", "shippingDetails"]) {
        expect(json).not.toContain(field);
      }
    }
    expect(JSON.parse(jsonLdString({ a: "</script>" })).a).toBe("</script>");
    expect(jsonLdString({ a: "</script>" })).not.toContain("<");
  });
});
