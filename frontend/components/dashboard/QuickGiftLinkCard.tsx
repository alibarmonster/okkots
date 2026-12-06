"use client";

import Link from "next/link";
import { ArrowUpRight, Link2 } from "lucide-react";

import { IconBadge } from "../brand/brand";

import { getFeaturedStocks } from "../../lib/registry";

export interface QuickGiftLinkCardProps {
  handle?: string;
}

const PRESET_AMOUNTS = [5, 10, 25, 50, 100];

/** Preview card showing the creator's platform-only gift link and accepted tokenized stocks. */
export function QuickGiftLinkCard({ handle = "alice" }: QuickGiftLinkCardProps) {
  return (
    <section className="sr-left flex flex-col justify-between rounded-[36px] bg-yellow p-6 text-ink sm:p-8">
      <div>
        <div className="flex items-center justify-between gap-3">
          <IconBadge icon={Link2} tone="white" size={48} />
          <span className="rotate-2 rounded-full bg-ink px-3 py-1.5 font-mono text-[12px] font-medium text-yellow">
            /{handle}
          </span>
        </div>
        <p className="mt-5 font-mono text-[11px] font-medium tracking-[0.08em] text-ink/75 uppercase">
          Tokenized stock gift page
        </p>
        <h3 className="display mt-1 text-[28px] leading-tight text-ink">
          Share your okkots gift link
        </h3>
        <p className="mt-1.5 text-[14.5px] font-medium text-ink/80">
          Supporters visit <span className="font-mono text-ink">/{handle}</span> to gift fractional
          tokenized stocks with a stream message—just like Saweria or SociaBuzz, settled in Base
          escrow.
        </p>

        <div className="mt-4">
          <p className="font-mono text-[11px] font-medium tracking-[0.08em] text-ink/75 uppercase">
            Supported stocks
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {getFeaturedStocks().map((stock) => (
              <span
                key={stock.symbol}
                className="rounded-full bg-card px-3 py-1.5 font-mono text-xs font-medium text-ink"
              >
                {stock.symbol}
              </span>
            ))}
          </div>
        </div>

        <div className="mt-4">
          <p className="font-mono text-[11px] font-medium tracking-[0.08em] text-ink/75 uppercase">
            Quick gift tiers
          </p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {PRESET_AMOUNTS.map((amt) => (
              <span
                key={amt}
                className="display rounded-full border-2 border-ink px-3 py-1 text-[15px] text-ink"
              >
                ${amt}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="mt-7">
        <Link
          href={`/${handle}`}
          className="inline-flex h-12 items-center gap-1.5 rounded-full bg-ink px-5 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
        >
          Visit /{handle}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      </div>
    </section>
  );
}
