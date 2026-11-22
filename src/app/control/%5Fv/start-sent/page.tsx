import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { startFormServesNow } from "@/app/_lib/intake/serve";
import { canonicalUrl } from "@/app/_lib/page-meta";
import { START_TITLE } from "../../start/copy";
import { StartBody } from "../../start/start-body";

/**
 * Issue #274: static, and `error` so it stays so: a request-data read anywhere in this page's tree
 * (`headers()`, `cookies()`, `searchParams`) fails the build instead of quietly making `/` uncacheable again.
 * `?sent=1` is the middleware's rewrite; `?site=` is read by the browser.
 */
export const dynamic = "error";

/**
 * `/start?sent=1`: the confirmation the start action redirects to. Reached only
 * through the middleware's rewrite on the control host (issue #274), so `/start`
 * itself can be a static page. Never indexed; canonical is `/start`.
 */
export const metadata: Metadata = {
  title: START_TITLE,
  alternates: { canonical: canonicalUrl("/start") },
  robots: { index: false, follow: false },
};

export default function StartSentPage() {
  if (!startFormServesNow()) notFound();
  return <StartBody sent />;
}
