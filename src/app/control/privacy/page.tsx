import type { Metadata } from "next";
import { PRIVACY_DESCRIPTION, canonicalUrl } from "@/app/_lib/page-meta";
import { PRIVACY_PAGE_APPROVED } from "../_components/launch-flags";
import { LegalPage } from "../_components/legal-page";

/**
 * `/privacy` on the control host, from `docs/legal/privacy.md`. Off until
 * `PRIVACY_PAGE_APPROVED` (see its conditions). Static: the file is read at
 * build, when the flag is on, and never at request time.
 */
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Privacy | CustomerReady",
  description: PRIVACY_DESCRIPTION,
  alternates: { canonical: canonicalUrl("/privacy") },
};

export default function PrivacyPage() {
  return <LegalPage name="privacy" approved={PRIVACY_PAGE_APPROVED} />;
}
