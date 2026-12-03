import type { Metadata } from "next";

/**
 * The one not-found page for every unmatched route (#273 item 3). Without its
 * own metadata it inherited the home page's title and og tags, so a missing
 * route such as `/login` looked like the homepage to a crawler.
 *
 * No `robots` here: Next.js already prints `<meta name="robots" content="noindex">`
 * on every 404 response, so setting it again shipped a second, different robots
 * tag on the same page.
 */
export const metadata: Metadata = {
  title: "Page not found | CustomerReady",
  openGraph: { title: "Page not found | CustomerReady" },
  twitter: { title: "Page not found | CustomerReady" },
};

export default function NotFound() {
  return (
    <main style={{ maxWidth: 560, margin: "0 auto", padding: "96px 20px", fontFamily: "system-ui, sans-serif" }}>
      <h1>Page not found</h1>
      <p>
        There is nothing at this address. <a href="/">Back to CustomerReady</a>. Owners sign in at{" "}
        <a href="/account">/account</a>.
      </p>
    </main>
  );
}
