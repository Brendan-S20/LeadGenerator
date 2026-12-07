import type { Metadata } from "next";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "../../_components/site-chrome";

const TITLE = "Not found here | CustomerReady";
const DESCRIPTION = "There is no site to claim at this link.";

/**
 * Issue #502: without its own metadata this page carried the home page's title
 * and "$149 a month" pitch (the fault #464 fixed on the site-wide 404). The
 * words are the page's own. `referrer` because the claim token is in the
 * address and this page now has links; Next.js prints `noindex` on every 404.
 * `./page`'s `generateMetadata` returns this same object for a refused link:
 * set here alone it holds only until the page's script runs, which puts the
 * page's own metadata back in the tab.
 */
export const metadata = {
  title: TITLE,
  description: DESCRIPTION,
  referrer: "no-referrer",
  openGraph: { title: TITLE, description: DESCRIPTION },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION },
} satisfies Metadata;

/**
 * The claim gate's one refusal (security review 2026-09-28, H1; ADR-0008
 * decision 1): unknown slug, missing token, bad, expired or other-slug token
 * all render this, with status 404, and nothing on it depends on which. The
 * words are the page's own prior not-found copy, unchanged; the usual reader
 * is an owner with an old link. The shared header and footer (issue #502) give
 * that owner a way on: the footer carries the address to ask for a resend.
 */
export default function ClaimNotFound() {
  return (
    <>
      <SiteHeader skipTo={MAIN_ID} />
      <main id={MAIN_ID} className="claim np-container-narrow">
        <style>{`.claim{padding:40px 20px 96px}.claim h1{margin:6px 0 14px}`}</style>
        <p className="np-eyebrow">CustomerReady</p>
        <h1 className="np-h1">Not found here</h1>
        <p className="np-body">There is no site to claim at this link. Check the link, or ask us to resend it.</p>
      </main>
      <SiteFooter />
      <style>{SITE_CHROME_CSS}</style>
    </>
  );
}
