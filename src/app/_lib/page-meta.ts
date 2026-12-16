import type { Metadata, ResolvingMetadata } from "next";
import { TIERS } from "@/lib/providers/billing";
import { MARKETING_ORIGIN } from "./crawl";

/**
 * Titles, descriptions and canonical URLs for the control host's public
 * pages (issue #60). Every canonical is absolute on the product domain, so a
 * preview deployment or a second host never claims to be the original.
 */

/** The home page's title, also the default for any control page without its own. */
/** Issue #240: "trade" came off with the hero's (Product review on PR #241). */
export const HOME_TITLE = "CustomerReady | Websites for local businesses";

/**
 * The home page's description, also the default for any control page without
 * its own. Issue #139: no waitlist line in any state.
 * The figure is Foundation's price; `page-meta.test.ts` checks it against the tier.
 */
export const HOME_DESCRIPTION =
  "Websites for local businesses anywhere in the US. Foundation is $149 a month, month to month.";

export const ACCOUNT_TITLE = "Your account | CustomerReady";

/** Issue #556: Brendan approved this line on 2026-12-10; /account no longer reuses the home description. */
export const ACCOUNT_DESCRIPTION = "Sign in to your CustomerReady account.";

export const PRIVACY_DESCRIPTION =
  "What CustomerReady collects when you use our site, why we keep it, how long we keep it, and what you can ask us to do.";

export const TERMS_DESCRIPTION =
  "The terms for a CustomerReady plan: what you get, price and billing, what is yours, and canceling.";

export const SAMPLES_DESCRIPTION =
  "Sample sites for made-up trade businesses. Each passed the same checks a site must pass before its owner sees it.";

/**
 * The absolute canonical URL of a control host path, for example `canonicalUrl("/terms")`.
 * Issue #555: the home page is the bare origin with no trailing slash, the form
 * Next already prints for the canonical and `og:url`, so the sitemap and the
 * JSON-LD name the exact same string.
 */
export function canonicalUrl(path: string): string {
  if (!path.startsWith("/")) throw new Error(`canonicalUrl needs a path starting with "/", got ${path}`);
  return path === "/" ? MARKETING_ORIGIN : `${MARKETING_ORIGIN}${path}`;
}

/** Issue #267: `/start` had the home description verbatim. Plain and factual; no claim beyond what the form does. */
export const START_DESCRIPTION =
  "Tell us about your business: what you do, where you work and how customers reach you. A person reads every request and replies by email.";

/**
 * A child page's `openGraph` with its own title and description and its own
 * URL. `openGraph` is replaced, not merged, by a child segment, so the
 * parent's resolved share image is carried over by hand (as on the home page).
 */
export async function pageOpenGraph(
  parent: ResolvingMetadata,
  page: { title: string; description: string; path: string },
): Promise<NonNullable<Metadata["openGraph"]>> {
  const og = (await parent).openGraph;
  // Issue #593: Next prints og:type only when `type` is set.
  return { type: "website", title: page.title, description: page.description, images: og?.images, url: canonicalUrl(page.path) };
}

/**
 * Issue #376: a child page's X card with its own title and description.
 * `twitter`, like `openGraph`, is replaced rather than merged by a child
 * segment, so a page that set only `openGraph` kept the home page's card
 * text. The card type and share image are carried over from the parent.
 */
export async function pageTwitter(
  parent: ResolvingMetadata,
  page: { title: string; description: string },
): Promise<NonNullable<Metadata["twitter"]>> {
  const tw = (await parent).twitter;
  return { card: tw?.card ?? "summary_large_image", title: page.title, description: page.description, images: tw?.images };
}

/**
 * Issue #60: the account pages' own title; robots.txt already keeps /account out of search.
 * Issue #556: noindex in the page as well as the middleware's header, and its own
 * description and og:title (approved wording). No canonical and no og:url here.
 * Issue #823: shared by /account, its billing pages and the plan page, which had the home page's.
 */
export async function accountMetadata(_: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const og = (await parent).openGraph;
  return {
    title: ACCOUNT_TITLE,
    description: ACCOUNT_DESCRIPTION,
    robots: { index: false, follow: false },
    openGraph: { title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION, images: og?.images },
    twitter: await pageTwitter(parent, { title: ACCOUNT_TITLE, description: ACCOUNT_DESCRIPTION }),
  };
}

/** `</script>` and HTML comment openers cannot end the JSON-LD block early. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

/** Issue #267: `Organization` and `WebSite` for `/`. */
export function homeJsonLd(): Record<string, unknown>[] {
  return [
    { "@context": "https://schema.org", "@type": "Organization", "@id": `${MARKETING_ORIGIN}/#organization`, name: "CustomerReady", url: canonicalUrl("/"), logo: `${MARKETING_ORIGIN}/brand/customerready-logo.png` },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      "@id": `${MARKETING_ORIGIN}/#website`,
      name: "CustomerReady",
      url: canonicalUrl("/"),
      publisher: { "@id": `${MARKETING_ORIGIN}/#organization` },
    },
  ];
}

/** The `id` of a plan's card in the pricing band, so a plan's offer can link to it (#274). */
export function planAnchor(tierId: string): string {
  return `plan-${tierId}`;
}

/**
 * Issue #267: one plan entry with an `Offer` per plan, prices read from `TIERS`, never typed here.
 * Issue #402: the plans are monthly subscription services, not shippable goods, so they are typed
 * `Service` (not `Product`). That keeps them out of Google's merchant-listing checks (shipping,
 * returns) without inventing either, and out of product-snippet checks without inventing ratings.
 * `brand` is an inline `Brand` object; the company is linked as `provider`.
 */
export function plansJsonLd(): Record<string, unknown>[] {
  return TIERS.filter((t) => t.available).map((t) => ({
    "@context": "https://schema.org",
    "@type": "Service",
    name: `CustomerReady ${t.name}`,
    description: `The ${t.name} plan: a website for your local business, ${t.priceUsd} dollars a month, month to month, with no setup fee.`,
    image: `${MARKETING_ORIGIN}/brand/customerready-logo.png`,
    brand: { "@type": "Brand", name: "CustomerReady" },
    provider: { "@id": `${MARKETING_ORIGIN}/#organization` },
    offers: {
      "@type": "Offer",
      url: canonicalUrl(`/#${planAnchor(t.id)}`),
      priceCurrency: "USD",
      price: t.priceUsd.toFixed(2),
      priceSpecification: { "@type": "UnitPriceSpecification", price: t.priceUsd.toFixed(2), priceCurrency: "USD", unitCode: "MON" },
      availability: "https://schema.org/InStock",
    },
  }));
}
