import type { MetadataRoute } from "next";
import { DISALLOWED_PATHS, MARKETING_ORIGIN } from "./_lib/crawl";

/**
 * `/robots.txt` for the control host (issue #26). The middleware passes a
 * root-level `.txt` through untouched on the control host only
 * (`isControlPublicAsset`), so this route answers there and nowhere else. A
 * tenant host never reaches it: `/robots.txt` there goes through the preview
 * gate or the custom domain lookup and is rewritten to the tenant renderer,
 * which keeps its own noindex answer (`src/middleware.crawl.test.ts`).
 */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: [...DISALLOWED_PATHS] }],
    sitemap: `${MARKETING_ORIGIN}/sitemap.xml`,
  };
}
