import type { Metadata } from "next";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { HomeBody } from "../../_components/home-body";

/**
 * Issue #274: static, and `error` so it stays so: a request-data read anywhere in this page's tree
 * (`headers()`, `cookies()`, `searchParams`) fails the build instead of quietly making `/` uncacheable again.
 * `?sent=1` is the middleware's rewrite; `?site=` is read by the browser.
 */
export const dynamic = "error";

/**
 * `/?sent=1`: the interest confirmation. Reached only through the middleware's
 * rewrite of `/?sent=1` on the control host (issue #274), so `/` itself can be
 * a static page. A confirmation is never indexed; its canonical is the home page.
 */
export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/") },
  robots: { index: false, follow: false },
};

export default function ControlHomeSent() {
  return <HomeBody sent />;
}
