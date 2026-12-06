import type { Metadata, ResolvingMetadata } from "next";
import { notFound } from "next/navigation";
import { pageTwitter } from "@/app/_lib/page-meta";
import { TAKEDOWN_HONEYPOT } from "@/app/_lib/takedown/store";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../../_components/site-chrome";
import { START_CSS } from "../../start/start-css";
import { submitTakedownAction } from "./actions";
import { TAKEDOWN_COPY } from "./copy";
import { TakedownForm } from "./takedown-form";

/**
 * `/takedown/<slug>` on the control host (issue #98, item 5): where the
 * notice at the bottom of an outreach site sends a business that wants its
 * site removed. Never indexed. The page looks the same for every well-formed
 * slug, held or not, so it reveals nothing about which businesses we hold;
 * the action stores a request only for a slug we hold.
 */
export const dynamic = "force-dynamic";

/*
 * Issue #462: without its own description and share cards the page inherited
 * the home page's ("Websites for local businesses... Foundation is $149 a
 * month"), so the link in an outreach notice, pasted into a text or chat,
 * previewed as a sales pitch. It now describes itself with its own approved
 * lead. No og:url and no canonical: the page stays out of the index.
 */
export async function generateMetadata(_props: unknown, parent: ResolvingMetadata): Promise<Metadata> {
  const title = TAKEDOWN_COPY.title;
  const description = TAKEDOWN_COPY.lead;
  return {
    title,
    description,
    robots: { index: false, follow: false },
    openGraph: { title, description, images: (await parent).openGraph?.images },
    twitter: await pageTwitter(parent, { title, description }),
  };
}

const SLUG = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/;

export default async function TakedownPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ sent?: string }> }) {
  const { slug } = await params;
  if (!SLUG.test(slug)) notFound();
  const sentParam = (await searchParams).sent;
  const sent = sentParam === "1" || sentParam === "photo" || sentParam === "text";
  // Issue #257: the thank-you for the scope the visitor chose.
  const sentBody = sentParam === "photo" ? TAKEDOWN_COPY.sentBodyPhoto : sentParam === "text" ? TAKEDOWN_COPY.sentBodyText : TAKEDOWN_COPY.sentBody;
  const action = submitTakedownAction.bind(null, slug);
  return (
    <>
      {/* Issue #454: styles first, before the header, as on /start (#441); after the
          footer, a slow streamed load painted the header unstyled and then shifted <main>. */}
      <style>{SITE_CHROME_CSS}</style>
      <style>{START_CSS}</style>
      {/* Issue #458: the "Skip to content" link every other control page has (#422). */}
      <SiteHeader skipTo={MAIN_ID} />
      <main className="st" id={MAIN_ID}>
        <div className="np-container">
          <div className="st-body">
            {sent ? (
              // Issue #456: a <div>, not a <header>; ARIA in HTML doesn't allow role="status" on <header>.
              <div className="st-intro" role="status">
                <h1 className="st-title">{TAKEDOWN_COPY.sentHeading}</h1>
                <p className="np-lead st-lead">{sentBody}</p>
              </div>
            ) : (
              <>
                <header className="st-intro">
                  <h1 className="st-title">{TAKEDOWN_COPY.heading}</h1>
                  <p className="np-lead st-lead">{TAKEDOWN_COPY.lead}</p>
                </header>
                <TakedownForm action={action} honeypot={TAKEDOWN_HONEYPOT} />
              </>
            )}
          </div>
        </div>
      </main>
      <SiteFooter />
    </>
  );
}
