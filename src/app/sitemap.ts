import type { MetadataRoute } from "next";
import { legalEffectiveDate, readLegal } from "./control/_components/legal";
import { sitemapPaths } from "./_lib/crawl";
import { canonicalUrl } from "./_lib/page-meta";

/**
 * `/sitemap.xml` for the control host (issue #26). Served on the control host
 * only, for the same reason as `./robots`. The list and its rules are in
 * `sitemapPaths`.
 *
 * Issue #274: `/privacy` and `/terms` carry `lastModified`, read from the
 * "Effective date" line of the document each page renders, never the build
 * time. The other pages have no date that means anything, so they carry none.
 *
 * Issue #555: each `<loc>` is the page's canonical URL, so home is
 * `https://customerready.app` with no trailing slash, as its canonical is.
 */
const LEGAL_PATHS = { "/privacy": "privacy", "/terms": "terms" } as const;

export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapPaths().map((path) => {
    const url = canonicalUrl(path);
    const name = (LEGAL_PATHS as Record<string, "privacy" | "terms">)[path];
    const lastModified = name ? legalEffectiveDate(readLegal(name)) : null;
    return lastModified ? { url, lastModified } : { url };
  });
}
