import type { Metadata, ResolvingMetadata } from "next";
import { PRIVACY_DESCRIPTION, canonicalUrl, pageOpenGraph, pageTwitter } from "@/app/_lib/page-meta";
import { PRIVACY_PAGE_APPROVED } from "../_components/launch-flags";
import { LegalPage } from "../_components/legal-page";

/**
 * `/privacy` on the control host, from `docs/legal/privacy.md`. Off until
 * `PRIVACY_PAGE_APPROVED` (see its conditions). Static: the file is read at
 * build, when the flag is on, and never at request time.
 */
export const dynamic = "force-static";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const title = "Privacy | CustomerReady";
  return {
    title,
    description: PRIVACY_DESCRIPTION,
    alternates: { canonical: canonicalUrl("/privacy") },
    openGraph: await pageOpenGraph(parent, { title, description: PRIVACY_DESCRIPTION, path: "/privacy" }),
    twitter: await pageTwitter(parent, { title, description: PRIVACY_DESCRIPTION }),
  };
}

export default function PrivacyPage() {
  return <LegalPage name="privacy" approved={PRIVACY_PAGE_APPROVED} />;
}
