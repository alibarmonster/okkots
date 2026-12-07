"use client";

import { Wallet } from "lucide-react";

import { IconBadge } from "../brand/brand";
import PortfolioTable, { type Position } from "../PortfolioTable";
import type { Address } from "../../lib/chain";

export interface PositionsSectionProps {
  wallet?: Address;
  positions?: Position[];
  now: number;
  /** Injected-wallet connect; omit when the wallet is the signed-in account's. */
  onConnect?: () => void;
  onRefund?: (position: Position) => void;
  /** False hides refund buttons (the account wallet cannot refund). Defaults to true. */
  canRefund?: boolean;
}

/** Wallet connection bar and sender/creator open positions table with expiry refunds. */
export function PositionsSection({
  wallet,
  positions,
  now,
  onConnect,
  onRefund,
  canRefund = true,
}: PositionsSectionProps) {
  return (
    <section className="sr-rise flex flex-col gap-5 rounded-[36px] bg-card p-6 sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <IconBadge icon={Wallet} tone="sky" size={52} />
          <div>
            <p className="font-mono text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
              Escrow positions
            </p>
            <h2 className="display mt-1 text-[28px] leading-tight text-ink">
              Sent gifts &amp; expired refunds
            </h2>
          </div>
        </div>

        {onConnect && (
          <button
            type="button"
            className={
              wallet
                ? "inline-flex h-12 w-fit cursor-pointer items-center gap-2 rounded-full bg-gain-50 px-5 text-[14px] font-bold text-gain"
                : "inline-flex h-12 w-fit cursor-pointer items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97]"
            }
            onClick={onConnect}
          >
            {wallet ? "Wallet connected" : "Connect wallet"}
          </button>
        )}
      </div>

      {!wallet && onConnect && (
        <p className="text-sm text-muted-foreground">
          Connect an Ethereum wallet to inspect gifts you sent and reclaim expired escrow
          positions.
        </p>
      )}

      {wallet && positions && (
        <div className="flex flex-col gap-3 border-t-2 border-dashed border-line pt-5">
          <h3 className="display text-[22px] text-ink">Your sent gifts &amp; stakes</h3>
          {!canRefund && (
            <p className="text-sm font-medium text-text-secondary">
              Refunds go back to the sending wallet; refunding from your account wallet isn&apos;t
              available yet.
            </p>
          )}
          {positions.length === 0 ? (
            <p className="text-sm font-medium text-text-secondary">
              No escrow positions found for this wallet.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <PortfolioTable now={now} positions={positions} onRefund={canRefund ? onRefund : undefined} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
