// App Router root layout: loads Tailwind, the three faces the landing page prints with, and the
// document shell every surface (gift, claim, overlay, dashboard) renders inside. Providers mounts
// Privy only when NEXT_PUBLIC_PRIVY_APP_ID is set; unconfigured, the tree is unchanged.
import type { Metadata } from "next";
import { Fira_Code, Playfair_Display, Source_Sans_3 } from "next/font/google";

import "./globals.css";
import { Providers } from "./providers";

/** Body face. Preloaded: it sets almost every word on the page. */
const sourceSans = Source_Sans_3({
  subsets: ["latin"],
  variable: "--font-source-sans",
  display: "swap",
});

/** Display face for headlines; stands in for Geist Serif via `--font-geist-serif`. */
const playfair = Playfair_Display({
  subsets: ["latin"],
  variable: "--font-playfair",
  display: "swap",
  preload: false,
});

/** Mono face for labels, prices and receipt figures. */
const firaCode = Fira_Code({
  subsets: ["latin"],
  variable: "--font-fira-code",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "okkots — gift a stock, not a tip",
  description:
    "Send a tokenized stock to a creator by handle. It waits in escrow, they claim it with a social login, and chat watches it grow on stream.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html
      lang="en"
      className={`${sourceSans.variable} ${playfair.variable} ${firaCode.variable}`}
    >
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
