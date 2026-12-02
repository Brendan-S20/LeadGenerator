import type { Metadata, ResolvingMetadata } from "next";
import { TERMS_DESCRIPTION, canonicalUrl, pageOpenGraph, pageTwitter } from "@/app/_lib/page-meta";
import { TERMS_PAGE_APPROVED } from "../_components/launch-flags";
import { LegalPage } from "../_components/legal-page";

/**
 * `/terms` on the control host, from `docs/legal/terms.md`. Off until
 * `TERMS_PAGE_APPROVED` (see its conditions). Static: the file is read at
 * build, when the flag is on, and never at request time.
 */
export const dynamic = "force-static";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const title = "Terms | CustomerReady";
  return {
    title,
    description: TERMS_DESCRIPTION,
    alternates: { canonical: canonicalUrl("/terms") },
    openGraph: await pageOpenGraph(parent, { title, description: TERMS_DESCRIPTION, path: "/terms" }),
    twitter: await pageTwitter(parent, { title, description: TERMS_DESCRIPTION }),
  };
}

export default function TermsPage() {
  return <LegalPage name="terms" approved={TERMS_PAGE_APPROVED} />;
}
