import type { Metadata, ResolvingMetadata } from "next";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { HomeBody } from "./_components/home-body";

/**
 * Issue #274: static, and `error` so it stays so: a request-data read anywhere in this page's tree
 * (`headers()`, `cookies()`, `searchParams`) fails the build instead of quietly making `/` uncacheable again.
 * `?sent=1` is the middleware's rewrite; `?site=` is read by the browser.
 */
export const dynamic = "error";

/**
 * The control host root, `/`. `src/middleware.ts` rewrites `/` on
 * `CONTROL_DOMAIN` (and `localhost`) to `/control`, which is this file.
 *
 * Landing v2, `docs/copy-funnel-spec.md` section 12, built only from the text
 * pinned in docs/03 "Ruling 2026-09-29 (sprint kk3)". The view is
 * `./_components/landing.tsx`; this file reads the request and the gates once
 * (`landingStateFromEnv`) and hands them over, so every coupling in the ruling
 * is decided in one place. `page.test.ts` pins every rendered sentence.
 *
 * Static (issue #274): this page reads no request data, so it is prerendered
 * and edge cached. `?sent=1` (see `src/app/api/interest/route.ts`) is rewritten
 * by the middleware to `./%5Fv/home-sent`, the confirmation variant.
 */
/**
 * Issue #60: the home page's canonical URL and `og:url`. Only this page sets
 * them, so no other control page claims to be the home page. `openGraph` is
 * replaced, not merged, by a child segment, so the parent's resolved share
 * image (`src/app/opengraph-image.tsx`) is carried over by hand.
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const og = (await parent).openGraph;
  return {
    alternates: { canonical: canonicalUrl("/") },
    openGraph: {
      type: "website", // Issue #593
      title: og?.title?.absolute,
      description: og?.description,
      images: og?.images,
      url: canonicalUrl("/"),
    },
  };
}

export default function ControlHome() {
  return <HomeBody sent={false} />;
}
