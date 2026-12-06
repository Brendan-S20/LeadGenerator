import type { Metadata } from "next";
import { PRODUCT_SURFACE_CSS } from "./control/_components/product-surface";
import { MAIN_ID, SITE_CHROME_CSS, SiteFooter, SiteHeader } from "./control/_components/site-chrome";

/**
 * The one not-found page for every unmatched route (#273 item 3). Without its
 * own metadata it inherited the home page's title and og tags, so a missing
 * route such as `/login` looked like the homepage to a crawler.
 *
 * No `robots` here: Next.js already prints `<meta name="robots" content="noindex">`
 * on every 404 response, so setting it again shipped a second, different robots
 * tag on the same page.
 */
const NOT_FOUND_TITLE = "Page not found | CustomerReady";
/**
 * Issue #464: without its own description the 404 kept the home page's
 * "Foundation is $149 a month" pitch in its description and og/X text, under
 * the title "Page not found". It uses the page's own first sentence instead,
 * so no new words. `twitter` is replaced rather than merged, so the large
 * card type is set again here; the share image still comes from the root.
 */
const NOT_FOUND_DESCRIPTION = "There is nothing at this address.";

export const metadata: Metadata = {
  title: NOT_FOUND_TITLE,
  description: NOT_FOUND_DESCRIPTION,
  openGraph: { title: NOT_FOUND_TITLE, description: NOT_FOUND_DESCRIPTION },
  twitter: { card: "summary_large_image", title: NOT_FOUND_TITLE, description: NOT_FOUND_DESCRIPTION },
};

/**
 * Issue #400: this page rendered bare, in system-ui with the browser's blue
 * underlined links and no header or footer, so a mistyped link on the
 * product's own domain looked like a broken site. Unmatched routes reach the
 * root not-found, outside the `/control` layout, so the page brings the
 * product surface (`.np` and its palette) and the shared header and footer
 * itself, as `/samples` and the legal pages do. Tenant hosts never reach it:
 * their catch-all route answers its own 404s (`app/site/[[...path]]`).
 * The words are unchanged.
 */
export default function NotFound() {
  return (
    <div className="np">
      <style>{PRODUCT_SURFACE_CSS}</style>
      <SiteHeader skipTo={MAIN_ID} />
      <main id={MAIN_ID}>
        <section className="np-section">
          <div className="np-container-narrow">
            <h1 className="np-h1">Page not found</h1>
            <p className="np-lead nf-lead">
              There is nothing at this address. <a href="/">Back to CustomerReady</a>. Owners sign in at{" "}
              <a href="/account">/account</a>.
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
      <style>{SITE_CHROME_CSS}</style>
      <style>{NOT_FOUND_CSS}</style>
    </div>
  );
}

const NOT_FOUND_CSS = `.nf-lead{margin-top:16px}.nf-lead a{text-decoration:underline;text-underline-offset:3px;color:var(--np-ink)}`;
