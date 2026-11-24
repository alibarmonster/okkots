"use client";

import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { FEATURED_STOCKS } from "../../lib/registry";

export interface QuickGiftLinkCardProps {
  handle?: string;
}

const PRESET_AMOUNTS = [5, 10, 25, 50, 100];

/** Preview card showing the creator's platform-only gift link and accepted tokenized stocks. */
export function QuickGiftLinkCard({ handle = "alice" }: QuickGiftLinkCardProps) {
  return (
    <section className="flex flex-col justify-between rounded-2xl border border-line bg-paper p-6 shadow-xs">
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">
            Tokenized stock gift page
          </p>
          <span className="rounded-full bg-azure-50 px-2.5 py-1 font-mono text-[11px] font-medium text-azure">
            /{handle}
          </span>
        </div>
        <h3 className="mt-2 text-lg font-semibold tracking-[-0.02em] text-ink">
          Share your okkots gift link
        </h3>
        <p className="mt-1 text-sm text-text-secondary">
          Supporters visit <span className="font-mono text-ink">/{handle}</span> to gift fractional
          tokenized stocks with a stream message—just like Saweria or SociaBuzz, settled in Base
          escrow.
        </p>

        <div className="mt-4">
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
            Supported stocks
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {FEATURED_STOCKS.map((stock) => (
              <span
                key={stock.symbol}
                className="rounded-full border border-line bg-paper-2 px-2.5 py-1 font-mono text-xs text-ink"
              >
                {stock.symbol}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <p className="font-mono text-[11px] tracking-[0.08em] text-muted-foreground uppercase">
            Quick gift tiers
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PRESET_AMOUNTS.map((amt) => (
              <span
                key={amt}
                className="rounded-full border border-line px-2.5 py-1 font-mono text-xs text-text-secondary"
              >
                ${amt}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-5">
        <Link
          href={`/${handle}`}
          className="inline-flex h-9 items-center gap-1.5 rounded-full bg-azure px-4 font-mono text-xs font-medium text-paper transition-colors hover:bg-azure-600"
        >
          Visit /{handle}
          <ArrowUpRight className="size-3.5" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
