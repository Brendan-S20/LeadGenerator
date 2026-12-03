import type { Metadata } from "next";
import type { ReactNode } from "react";
import { SiteAnalytics } from "./_components/site-analytics";
import { DEFAULT_CONTROL_DOMAIN } from "./_lib/origin";
import { HOME_DESCRIPTION, HOME_TITLE } from "./_lib/page-meta";

/**
 * Issue #139: the description states the offer in every billing and start
 * form state. The waitlist line that was keyed on `START_FORM_LIVE` (issue #53)
 * outlived the waitlist once live billing opened (#131), so it is gone.
 */
const DESCRIPTION = HOME_DESCRIPTION;

/**
 * `og:image` comes from `./opengraph-image.tsx` (issue #26); Next adds it to
 * `openGraph` and `twitter` itself. Its URL is absolute: on the production
 * deployment it is built on the product domain, and on a preview deployment
 * Next's own default (that deployment's address) is kept, so a link shared
 * from a preview shows the preview's image.
 *
 * Issue #60: the title says what CustomerReady is. It is also the default for
 * any control page without its own; each public page sets its canonical URL
 * itself (`./_lib/page-meta.ts`), so no page inherits the home page's.
 */
export const metadata: Metadata = {
  ...(process.env.VERCEL_ENV === "production" ? { metadataBase: new URL(`https://${DEFAULT_CONTROL_DOMAIN}`) } : {}),
  title: HOME_TITLE,
  description: DESCRIPTION,
  openGraph: {
    title: HOME_TITLE,
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: DESCRIPTION,
  },
  // The home screen and bookmark tile on iPhone and iPad: `public/apple-touch-icon.png`,
  // the CR monogram, 180 x 180 on the product surface. Without it Safari
  // shows a page screenshot and its default probe of this path 404s.
  // Control host only: the middleware serves `public/` files there alone.
  icons: { apple: "/apple-touch-icon.png" },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <SiteAnalytics />
      </body>
    </html>
  );
}
