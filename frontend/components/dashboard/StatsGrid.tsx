"use client";

import type { Portfolio } from "../../lib/escrow";
import { formatUSD } from "../../lib/format";

/** Skeleton labels in the live grid's order, so loading never shifts layout. */
export const GRID_KEYS = [
  "portfolio value",
  "pending",
  "claimed",
  "gifts received",
  "gifts sent",
] as const;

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

/** Creator portfolio summary grid + honest unconfigured/loading states. */
export function StatsGrid({ state, portfolio, giftsSent }: StatsGridProps) {
  if (state === "unconfigured") {
    return (
      <section className="rounded-2xl border border-line bg-paper p-6">
        <p role="status" className="break-words text-sm font-medium text-amber-600">
          indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP — no live data is shown rather than a
          portfolio of zeros
        </p>
      </section>
    );
  }

  if (state === "loading") {
    return (
      <section className="rounded-2xl border border-line bg-paper p-6">
        <dl
          className="grid grid-cols-2 gap-4 sm:grid-cols-5"
          aria-busy="true"
          data-testid="portfolio-skeleton"
        >
          {GRID_KEYS.map((k) => (
            <div key={k} className="rounded-xl border border-line bg-paper-2 p-4">
              <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
                {k}
              </dt>
              <dd className="mt-2 h-6 w-24 animate-pulse rounded bg-ink/15" />
            </div>
          ))}
        </dl>
      </section>
    );
  }

  if (state === "live" && portfolio) {
    return (
      <section className="rounded-2xl border border-line bg-paper p-6 shadow-xs">
        <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="break-words text-2xl font-semibold tracking-[-0.02em] text-ink">
            @{portfolio.handle} on {portfolio.platform}
          </h2>
          <span className="font-mono text-xs text-muted-foreground">deposit cost basis</span>
        </div>

        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          <div className="rounded-xl border border-line bg-paper-2 p-4">
            <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
              portfolio value
            </dt>
            <dd className="mt-2 text-lg font-semibold text-ink tabular">
              {formatUSD(usd(portfolio.pendingCostBasis + portfolio.claimedCostBasis))}
              <small className="ml-1 block text-xs font-normal text-muted-foreground">
                deposit cost basis
              </small>
            </dd>
          </div>

          <div className="rounded-xl border border-line bg-paper-2 p-4">
            <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
              pending
            </dt>
            <dd className="mt-2 font-mono text-sm font-medium text-ink tabular">
              {portfolio.pendingAmount.toString()} raw units
            </dd>
          </div>

          <div className="rounded-xl border border-line bg-paper-2 p-4">
            <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
              claimed
            </dt>
            <dd className="mt-2 font-mono text-sm font-medium text-ink tabular">
              {portfolio.claimedAmount.toString()} raw units
            </dd>
          </div>

          <div className="rounded-xl border border-line bg-paper-2 p-4">
            <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
              gifts received
            </dt>
            <dd className="mt-2 font-mono text-lg font-semibold text-ink tabular">
              {portfolio.totalGifts}
            </dd>
          </div>

          <div className="rounded-xl border border-line bg-paper-2 p-4">
            <dt className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
              gifts sent
            </dt>
            <dd className="mt-2 font-mono text-lg font-semibold text-ink tabular">
              {giftsSent ?? "—"}
            </dd>
          </div>
        </dl>
      </section>
    );
  }

  return null;
}
