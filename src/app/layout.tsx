import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import { DEFAULT_CONTROL_DOMAIN } from "./_lib/origin";
import { START_FORM_LIVE } from "./_lib/intake/flag";
import { HOME_TITLE } from "./_lib/page-meta";

/**
 * Issue #53: the waitlist line goes with the waitlist. Once `START_FORM_LIVE`
 * is on, the description states the offer and no longer says we are building.
 */
const DESCRIPTION_WAITLIST =
  "CustomerReady is building websites for local trade businesses anywhere in the US. Join the waitlist.";
const DESCRIPTION_START =
  "Websites for local trade businesses anywhere in the US. Foundation is $149 a month, month to month.";
const DESCRIPTION = START_FORM_LIVE ? DESCRIPTION_START : DESCRIPTION_WAITLIST;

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
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        {children}
        <Analytics />
      </body>
    </html>
  );
}
