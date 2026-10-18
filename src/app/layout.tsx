import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";
import { DEFAULT_CONTROL_DOMAIN } from "./_lib/origin";

const DESCRIPTION =
  "CustomerReady is building websites for local trade businesses anywhere in the US. Join the waitlist.";

/**
 * `og:image` comes from `./opengraph-image.tsx` (issue #26); Next adds it to
 * `openGraph` and `twitter` itself. Its URL is absolute: on the production
 * deployment it is built on the product domain, and on a preview deployment
 * Next's own default (that deployment's address) is kept, so a link shared
 * from a preview shows the preview's image.
 */
export const metadata: Metadata = {
  ...(process.env.VERCEL_ENV === "production" ? { metadataBase: new URL(`https://${DEFAULT_CONTROL_DOMAIN}`) } : {}),
  title: "CustomerReady",
  description: DESCRIPTION,
  openGraph: {
    title: "CustomerReady",
    description: DESCRIPTION,
  },
  twitter: {
    card: "summary_large_image",
    title: "CustomerReady",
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
