import type { Metadata } from "next";
import { TERMS_DESCRIPTION, canonicalUrl } from "@/app/_lib/page-meta";
import { TERMS_PAGE_APPROVED } from "../_components/launch-flags";
import { LegalPage } from "../_components/legal-page";

/**
 * `/terms` on the control host, from `docs/legal/terms.md`. Off until
 * `TERMS_PAGE_APPROVED` (see its conditions). Static: the file is read at
 * build, when the flag is on, and never at request time.
 */
export const dynamic = "force-static";

export const metadata: Metadata = {
  title: "Terms | CustomerReady",
  description: TERMS_DESCRIPTION,
  alternates: { canonical: canonicalUrl("/terms") },
};

export default function TermsPage() {
  return <LegalPage name="terms" approved={TERMS_PAGE_APPROVED} />;
}
