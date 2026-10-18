import type { ReactNode } from "react";
import { Analytics } from "@vercel/analytics/next";

const DESCRIPTION =
  "CustomerReady is building websites for local trade businesses anywhere in the US. Join the waitlist.";

export const metadata = {
  title: "CustomerReady",
  description: DESCRIPTION,
  openGraph: {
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
