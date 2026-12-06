"use client";

import { useEffect, useState } from "react";
import { useReducedMotion } from "motion/react";

import { PriceTicker, type TickerItem } from "@/components/ui/price-ticker/price-ticker";

interface StockSeed {
  ticker: string;
  logo: string;
  brand: string;
  priceUsd8: bigint;
  change24h: number;
}

const STOCKS: StockSeed[] = [
  { ticker: "AAPLc", logo: "apple", brand: "#26172e", priceUsd8: 231_36000000n, change24h: 0.0142 },
  { ticker: "NVDAc", logo: "nvidia", brand: "#76b900", priceUsd8: 144_28000000n, change24h: 0.0318 },
  { ticker: "MSFTc", logo: "microsoft", brand: "#00a4ef", priceUsd8: 428_90000000n, change24h: 0.0085 },
  { ticker: "GOOGLc", logo: "google", brand: "#4285f4", priceUsd8: 179_45000000n, change24h: -0.0041 },
  { ticker: "METAc", logo: "meta", brand: "#0081fb", priceUsd8: 592_10000000n, change24h: 0.0196 },
  { ticker: "NFLXc", logo: "netflix", brand: "#e50914", priceUsd8: 884_75000000n, change24h: 0.0224 },
  { ticker: "COINc", logo: "coinbase", brand: "#0052ff", priceUsd8: 298_40000000n, change24h: 0.0475 },
  { ticker: "PYPLc", logo: "paypal", brand: "#003087", priceUsd8: 86_12000000n, change24h: -0.0112 },
  { ticker: "SPOTc", logo: "spotify", brand: "#1ed760", priceUsd8: 467_30000000n, change24h: 0.0164 },
  { ticker: "SHOPc", logo: "shopify", brand: "#95bf46", priceUsd8: 109_85000000n, change24h: 0.0273 },
  { ticker: "ABNBc", logo: "airbnb", brand: "#ff5a5f", priceUsd8: 138_60000000n, change24h: -0.0068 },
  { ticker: "ADBEc", logo: "adobe", brand: "#eb1000", priceUsd8: 512_04000000n, change24h: 0.0052 },
  { ticker: "CRMc", logo: "salesforce", brand: "#00a1e0", priceUsd8: 334_90000000n, change24h: 0.0119 },
];

const INITIAL_ITEMS: TickerItem[] = STOCKS.map((stock) => ({
  label: stock.ticker,
  token: {
    symbol: stock.ticker,
    iconUrl: `/logos/${stock.logo}.svg`,
    color: stock.brand,
  },
  price: stock.priceUsd8,
  priceDecimals: 8,
  change24h: stock.change24h,
}));

const TICK_DELTAS = [12000000n, -8000000n, 24000000n, -15000000n, 9000000n];

/** Seamless live price ticker of tokenized stock pairs on Base with rolling digits. */
export function TickerMarquee() {
  const reduceMotion = useReducedMotion() ?? false;
  const [items, setItems] = useState<TickerItem[]>(INITIAL_ITEMS);

  useEffect(() => {
    if (reduceMotion) return;
    let step = 0;
    const timer = window.setInterval(() => {
      const targetIndex = step % STOCKS.length;
      const delta = TICK_DELTAS[step % TICK_DELTAS.length];
      step += 1;
      setItems((prev) =>
        prev.map((item, idx) =>
          idx === targetIndex
            ? {
                ...item,
                price: item.price + delta > 0n ? item.price + delta : item.price,
              }
            : item,
        ),
      );
    }, 2600);
    return () => window.clearInterval(timer);
  }, [reduceMotion]);

  return (
    <section aria-label="Tokenized stocks" className="overflow-hidden py-10">
      <div className="sr-sway -mx-4 -rotate-[1.5deg] bg-yellow px-4 py-4 shadow-[0_14px_0_-6px_var(--color-pink)]">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 px-5 sm:px-8 md:flex-row md:items-center md:gap-8 lg:px-12">
          <div className="shrink-0 md:w-52">
            <p className="display text-[22px] leading-none text-ink">Tokenized stocks on Base</p>
            <p className="mt-1.5 text-[12px] font-semibold text-ink/75">
              Examples. The approved list applies.
            </p>
          </div>

          <div className="min-w-0 flex-1 overflow-hidden">
            <PriceTicker
              items={items}
              speed={40}
              label="Tokenized stock prices on Base"
              className="border-y-0 bg-transparent py-1"
            />
          </div>
        </div>
      </div>
    </section>
  );
}
