import type { MetadataRoute } from "next";
import { MARKETING_ORIGIN, sitemapPaths } from "./_lib/crawl";

/**
 * `/sitemap.xml` for the control host (issue #26). Served on the control host
 * only, for the same reason as `./robots`. The list and its rules are in
 * `sitemapPaths`.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  return sitemapPaths().map((path) => ({ url: `${MARKETING_ORIGIN}${path}` }));
}
