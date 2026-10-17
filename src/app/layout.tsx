import type { ReactNode } from "react";

const DESCRIPTION =
  "See your finished website before you pay for it. Written from what is public about your business, and hosted by us.";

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
