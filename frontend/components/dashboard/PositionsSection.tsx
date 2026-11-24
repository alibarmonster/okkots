"use client";

import PortfolioTable, { type Position } from "../PortfolioTable";
import type { Address } from "../../lib/chain";

export interface PositionsSectionProps {
  wallet?: Address;
  positions?: Position[];
  now: number;
  onConnect: () => void;
  onRefund: (position: Position) => void;
}

/** Wallet connection bar and sender/creator open positions table with expiry refunds. */
export function PositionsSection({
  wallet,
  positions,
  now,
  onConnect,
  onRefund,
}: PositionsSectionProps) {
  return (
    <section className="flex flex-col gap-4 rounded-2xl border border-line bg-paper p-6 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">
            Escrow positions
          </p>
          <h2 className="mt-1 text-lg font-semibold tracking-[-0.02em] text-ink">
            Sent gifts &amp; expired refunds
          </h2>
        </div>

        <button
          type="button"
          className="inline-flex h-10 w-fit cursor-pointer items-center rounded-full bg-emerald-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-emerald-700"
          onClick={onConnect}
        >
          {wallet ? "Wallet connected" : "Connect wallet"}
        </button>
      </div>

      {wallet && positions && (
        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <h3 className="text-xl font-bold text-ink">Your positions in this handle</h3>
          <div className="overflow-x-auto">
            <PortfolioTable now={now} positions={positions} onRefund={onRefund} />
          </div>
        </div>
      )}
    </section>
  );
}
