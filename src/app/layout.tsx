import type { ReactNode } from "react";

const DESCRIPTION =
  "CustomerReady is building websites for local trade businesses. Join the waitlist.";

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
      <body>{children}</body>
    </html>
  );
}
