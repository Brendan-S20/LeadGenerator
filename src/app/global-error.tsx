"use client";

import { PRODUCT_SURFACE_CSS } from "./control/_components/product-surface";

/**
 * Issue #466: with no error page of its own, a server error on a control page
 * (home, /samples, /start, /terms, /privacy, /account) rendered Next's default:
 * `<html>` with no `lang`, no heading, the line "Application error: a
 * server-side exception has occurred … (see the server logs …)", and the home
 * page's title and "Foundation is $149 a month" pitch as its description and
 * og/X text. This page replaces it on every control route. Tenant sites never
 * reach it: their catch-all route handler answers its own errors.
 *
 * It replaces the root layout, so it brings its own `<html lang>`, title and
 * description (React hoists them into `<head>`) and the product surface CSS,
 * and depends on nothing that could itself have thrown. No price, no claim.
 */
export const ERROR_TITLE = "Something went wrong | CustomerReady";
export const ERROR_HEADING = "Something went wrong";
export const ERROR_DESCRIPTION = "This page could not load.";

const ERROR_CSS = `.ge-lead{margin-top:16px}.ge-lead a{text-decoration:underline;text-underline-offset:3px;color:var(--np-ink)}.ge-retry{margin-top:24px;font:inherit;padding:12px 20px;border-radius:8px;border:1px solid var(--np-ink);background:transparent;color:var(--np-ink);cursor:pointer}.ge-retry:focus-visible{outline:3px solid var(--np-ink);outline-offset:3px}`;

/**
 * "Try again" reloads the page. Next's `reset()` only re-renders the client
 * tree, so after a server error it sends no request and the error stays
 * (Sentry, PR #467); a reload asks the server again.
 */
export function retry(): void {
  window.location.reload();
}

export default function GlobalError(_props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <head>
        <title>{ERROR_TITLE}</title>
        <meta name="description" content={ERROR_DESCRIPTION} />
      </head>
      <body>
        <div className="np">
          <style>{PRODUCT_SURFACE_CSS}</style>
          <style>{ERROR_CSS}</style>
          <main id="main">
            <section className="np-section">
              <div className="np-container-narrow">
                <h1 className="np-h1">{ERROR_HEADING}</h1>
                <p className="np-lead ge-lead">
                  {ERROR_DESCRIPTION} <a href="/">Back to CustomerReady</a>.
                </p>
                <button type="button" className="ge-retry" onClick={retry}>
                  Try again
                </button>
              </div>
            </section>
          </main>
        </div>
      </body>
    </html>
  );
}
