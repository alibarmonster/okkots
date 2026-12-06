"use client";

import { CircleDollarSign, Gift, Hourglass, PartyPopper, Send, type LucideIcon } from "lucide-react";

import { Eye, IconBadge, TONE, type Tone } from "../brand/brand";
import type { Portfolio } from "../../lib/escrow";
import { formatUSD } from "../../lib/format";
import { SectionHeading } from "./SectionHeading";

/** Skeleton labels in the live grid's order, so loading never shifts layout. */
export const GRID_KEYS = [
  "portfolio value",
  "pending",
  "claimed",
  "gifts received",
  "gifts sent",
] as const;

type GridKey = (typeof GRID_KEYS)[number];

/** Each tile's colour and icon; the first tile is the big one. */
const TILE: Record<GridKey, { tone: Tone; badge: Tone; icon: LucideIcon }> = {
  "portfolio value": { tone: "pink", badge: "yellow", icon: CircleDollarSign },
  pending: { tone: "yellow", badge: "white", icon: Hourglass },
  claimed: { tone: "lilac", badge: "pink", icon: PartyPopper },
  "gifts received": { tone: "sky", badge: "white", icon: Gift },
  "gifts sent": { tone: "orange", badge: "white", icon: Send },
};

const GRID = "grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4";
const BIG = "col-span-2 sm:row-span-2";
const LABEL = "font-mono text-[11px] font-medium tracking-[0.06em] uppercase opacity-80";

export type DashboardDataState = "loading" | "unconfigured" | "live" | "error";

export interface StatsGridProps {
  state: DashboardDataState;
  portfolio?: Portfolio;
  giftsSent?: number;
}

/** Raw 8-decimal cost basis → USD number. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

function Tile({ k, big, children }: { k: GridKey; big?: boolean; children: React.ReactNode }) {
  const t = TILE[k];
  const order = GRID_KEYS.indexOf(k);
  return (
    <div
      style={{ "--sr-delay": `${order * 6}%` } as React.CSSProperties}
      className={`sr-pop flex flex-col rounded-[28px] p-5 ${TONE[t.tone]} ${big ? `${BIG} justify-between sm:p-7` : ""}`}
    >
      <div className="flex items-start justify-between gap-3">
        <dt className={LABEL}>{k}</dt>
        <IconBadge icon={t.icon} tone={t.badge} size={big ? 52 : 40} />
      </div>
      {children}
    </div>
  );
}

/** Creator portfolio summary as colour tiles, plus honest unconfigured/loading states. */
export function StatsGrid({ state, portfolio, giftsSent }: StatsGridProps) {
  if (state === "unconfigured") {
    return (
      <section className="flex flex-wrap items-center gap-5 rounded-[36px] bg-card p-6 sm:p-8">
        <span className="flex gap-1 text-[44px]" aria-hidden="true">
          <Eye size="0.9em" outlined />
          <Eye size="0.9em" outlined blinkDelay={80} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="display text-[26px] leading-tight">No live numbers yet</h2>
          <p
            role="status"
            className="mt-2 w-fit rounded-2xl bg-yellow-200 px-3 py-2 font-mono text-[12.5px] break-words text-ink"
          >
            indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP — no live data is shown rather than a
            portfolio of zeros
          </p>
        </div>
      </section>
    );
  }

  if (state === "loading") {
    return (
      <section>
        <dl className={GRID} aria-busy="true" data-testid="portfolio-skeleton">
          {GRID_KEYS.map((k, i) => (
            <Tile key={k} k={k} big={i === 0}>
              <dd className={`mt-4 animate-pulse rounded-full bg-current/15 ${i === 0 ? "h-14 w-48" : "h-7 w-24"}`} />
            </Tile>
          ))}
        </dl>
      </section>
    );
  }

  if (state === "live" && portfolio) {
    return (
      <section aria-labelledby="portfolio-stats">
        <SectionHeading
          id="portfolio-stats"
          title={`@${portfolio.handle} on ${portfolio.platform}`}
          meta="deposit cost basis"
        />

        <dl className={GRID}>
          <Tile k="portfolio value" big>
            <dd className="mt-8">
              <span className="display block text-[clamp(2.75rem,7vw,4.75rem)] leading-none tracking-[-0.05em] tabular">
                {formatUSD(usd(portfolio.pendingCostBasis + portfolio.claimedCostBasis))}
              </span>
              <small className="mt-2 block text-[13px] font-semibold opacity-85">deposit cost basis</small>
            </dd>
          </Tile>

          <Tile k="pending">
            <dd className="mt-4">
              <span className="display block text-[28px] leading-none tabular">
                {formatUSD(usd(portfolio.pendingCostBasis))}
              </span>
              <span className="mt-2 block font-mono text-[12px] leading-snug font-medium break-all tabular opacity-85">
                {portfolio.pendingAmount.toString()} raw units
              </span>
            </dd>
          </Tile>

          <Tile k="claimed">
            <dd className="mt-4">
              <span className="display block text-[28px] leading-none tabular">
                {formatUSD(usd(portfolio.claimedCostBasis))}
              </span>
              <span className="mt-2 block font-mono text-[12px] leading-snug font-medium break-all tabular opacity-85">
                {portfolio.claimedAmount.toString()} raw units
              </span>
            </dd>
          </Tile>

          <Tile k="gifts received">
            <dd className="mt-4">
              <span className="display block text-[40px] leading-none tabular">{portfolio.totalGifts}</span>
              <span className="mt-2 block text-[12px] font-semibold opacity-85">all-time on-chain</span>
            </dd>
          </Tile>

          <Tile k="gifts sent">
            <dd className="mt-4">
              <span className="display block text-[40px] leading-none tabular">{giftsSent ?? "—"}</span>
              <span className="mt-2 block text-[12px] font-semibold opacity-85">connected wallet</span>
            </dd>
          </Tile>
        </dl>
      </section>
    );
  }

  return null;
}
