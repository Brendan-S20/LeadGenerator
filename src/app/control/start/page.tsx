import type { Metadata, ResolvingMetadata } from "next";
import { START_DESCRIPTION, canonicalUrl, pageOpenGraph } from "@/app/_lib/page-meta";
import { notFound } from "next/navigation";
import { startFormServesNow } from "@/app/_lib/intake/serve";
import { START_FORM_LIVE } from "@/app/_lib/intake/flag";
import { PRIVACY_PAGE_APPROVED, TERMS_PAGE_APPROVED } from "../_components/launch-flags";
import { SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../_components/site-chrome";
import { submitStartAction } from "./actions";
import { START_TITLE } from "./copy";
import { START_CSS } from "./start-css";
import { StartForm } from "./start-form";
import { claimRequestNote } from "./claim-request";
import { StartSent } from "./start-form-view";

/**
 * `/start` on the control host: the trade start form (ADR-0032). The
 * middleware already rewrites control-host paths to `/control/*`.
 *
 * 404 unless `startFormServesNow()` (see `src/app/_lib/intake/flag.ts`):
 * files mode serves for local dev and screenshots; postgres mode needs
 * `START_FORM_LIVE`. `?sent=1` is the confirmation the
 * action redirects to, so a reload never posts twice.
 */
export const dynamic = "force-dynamic";

export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  return {
    title: START_TITLE,
    description: START_DESCRIPTION,
    alternates: { canonical: canonicalUrl("/start") },
    openGraph: await pageOpenGraph(parent, { title: START_TITLE, description: START_DESCRIPTION, path: "/start" }),
    robots: START_FORM_LIVE ? undefined : { index: false, follow: false },
  };
}

export default async function StartPage({ searchParams }: { searchParams: Promise<{ sent?: string; site?: string }> }) {
  if (!startFormServesNow()) notFound();
  const q = await searchParams;
  const sent = q.sent === "1";
  const note = claimRequestNote(q.site);
  return (
    <>
      <SiteHeader />
      <main className="st">
        <div className="np-container">
          {sent ? (
            <StartSent />
          ) : (
            <StartForm action={submitStartAction} links={{ terms: TERMS_PAGE_APPROVED, privacy: PRIVACY_PAGE_APPROVED }} {...(note ? { initial: { notes: note } } : {})} />
          )}
        </div>
      </main>
      <SiteFooter />
      <style>{SITE_CHROME_CSS}</style>
      <style>{START_CSS}</style>
    </>
  );
}
