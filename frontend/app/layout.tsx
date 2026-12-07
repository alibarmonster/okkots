// App Router root layout: loads Tailwind, the self-hosted brand faces (Bricolage Grotesque
// for display, Plus Jakarta Sans for text, DM Mono for data) and the document shell every
// surface (gift, claim, overlay, dashboard) renders inside. Fonts ship from app/fonts so a
// build never depends on reaching Google Fonts. Providers mounts Privy only when
// NEXT_PUBLIC_PRIVY_APP_ID is set; unconfigured, the tree is unchanged.
import type { Metadata } from "next";
import localFont from "next/font/local";

import "./globals.css";
import { Providers } from "./providers";

/** Chunky display face for headlines, the wordmark and big numbers. */
const bricolage = localFont({
  src: "./fonts/BricolageGrotesque-Variable.woff2",
  weight: "200 800",
  variable: "--font-bricolage",
  display: "swap",
});

/** Text face for body copy, labels and controls. */
const jakarta = localFont({
  src: "./fonts/PlusJakartaSans-Variable.woff2",
  weight: "200 800",
  variable: "--font-jakarta",
  display: "swap",
});

/** Mono face for tickers, amounts, handles and durations. */
const dmMono = localFont({
  src: [
    { path: "./fonts/DMMono-Regular.woff2", weight: "400", style: "normal" },
    { path: "./fonts/DMMono-Medium.woff2", weight: "500", style: "normal" },
  ],
  variable: "--font-dm-mono",
  display: "swap",
  preload: false,
});

export const metadata: Metadata = {
  title: "okkots — gift a stock, not a tip",
  description:
    "Send a tokenized stock to a creator by handle. It waits in escrow, they claim it with an email sign-in, and chat watches it grow on stream.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${bricolage.variable} ${jakarta.variable} ${dmMono.variable}`}>
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
