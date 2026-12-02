import type { Metadata, ResolvingMetadata } from "next";
import { START_DESCRIPTION, canonicalUrl, pageOpenGraph, pageTwitter } from "@/app/_lib/page-meta";
import { notFound } from "next/navigation";
import { startFormServesNow } from "@/app/_lib/intake/serve";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { START_TITLE } from "./copy";
import { StartBody } from "./start-body";

/**
 * Issue #274: static, and `error` so it stays so: a request-data read anywhere in this page's tree
 * (`headers()`, `cookies()`, `searchParams`) fails the build instead of quietly making `/` uncacheable again.
 * `?sent=1` is the middleware's rewrite; `?site=` is read by the browser.
 */
export const dynamic = "error";

/**
 * `/start` on the control host: the trade start form (ADR-0032). The
 * middleware already rewrites control-host paths to `/control/*`.
 *
 * 404 unless `startFormServesNow()` (see `src/app/_lib/intake/flag.ts`):
 * files mode serves for local dev and screenshots; postgres mode needs
 * `START_FORM_LIVE`. Static (issue #274): the page reads no request data, so it
 * is prerendered and edge cached. `?sent=1` is the confirmation the action
 * redirects to, so a reload never posts twice; the middleware rewrites it to
 * `./%5Fv/start-sent` (`../%5Fv/start-sent/page.tsx`). `?site=<slug>` prefills
 * the note in the browser (`StartForm`).
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return {
    title: START_TITLE,
    description: START_DESCRIPTION,
    alternates: { canonical: canonicalUrl("/start") },
    openGraph: await pageOpenGraph(parent, { title: START_TITLE, description: START_DESCRIPTION, path: "/start" }),
    twitter: await pageTwitter(parent, { title: START_TITLE, description: START_DESCRIPTION }),
    robots: START_FORM_LIVE ? undefined : { index: false, follow: false },
  };
}

export default function StartPage() {
  if (!startFormServesNow()) notFound();
  return <StartBody sent={false} />;
}
