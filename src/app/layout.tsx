import type { ReactNode } from "react";

export const metadata = {
  title: "Northlight",
  description: "Your website, your Google profile, and your reviews, handled.",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
