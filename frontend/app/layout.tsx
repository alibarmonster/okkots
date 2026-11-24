// App Router root layout: loads Tailwind, Host Grotesk & DM Mono, and the document shell
// every surface (gift, claim, overlay, dashboard) renders inside. Providers mounts
// Privy only when NEXT_PUBLIC_PRIVY_APP_ID is set; unconfigured, the tree is unchanged.
import type { Metadata } from "next";
import { DM_Mono, Host_Grotesk } from "next/font/google";

import "./globals.css";
import { Providers } from "./providers";

/** Primary sans and display face. */
const hostGrotesk = Host_Grotesk({
  subsets: ["latin"],
  variable: "--font-host-grotesk",
  display: "swap",
});

/** Mono face for tickers, amounts, handles and durations. */
const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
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
      className={`${hostGrotesk.variable} ${dmMono.variable}`}
    >
      <body className="min-h-dvh bg-paper font-sans text-ink antialiased">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
