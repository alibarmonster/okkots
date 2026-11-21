// App Router root layout: loads Tailwind and sets the document shell every
// surface (gift, claim, overlay, dashboard) renders inside.
import type { Metadata } from "next";

import "./globals.css";

export const metadata: Metadata = {
  title: "StonkGift",
  description:
    "Gift a stock to a creator by handle; the creator claims it without holding ETH.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body className="min-h-dvh bg-neutral-950 font-sans text-neutral-100 antialiased">
        {children}
      </body>
    </html>
  );
}
