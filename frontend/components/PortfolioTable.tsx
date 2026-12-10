"use client";
// Portfolio table per Task 34: the dashboard's per-handle positions —
// gifts the connected wallet sent to the handle plus its stakes in the
// handle's pots — with a refund action that appears only once the claim
// window has closed (`now >= expiry`) and the position is still PENDING.
// The totals row sums every rendered row's raw 8-decimal cost basis, the
// same "deposit cost basis" the overlay labels, because the table has no
// live feed to price it at market. Pot rows link to the F1 pot claim
// page, where the milestone badge and the lifecycle buttons live.
import Link from "next/link";

import { type Address, type DeploymentSheet } from "../lib/chain";
import { formatUSD } from "../lib/format";
import { findStockByAddress, type ResolvedStock } from "../lib/registry";
import { checksumAddress, formatAmount, truncateAddress } from "../lib/web3/format";
import { TokenIcon } from "../lib/web3/icons";

/** What a row is: one sent gift or one pot contribution of the wallet. */
export interface Position {
  /** Gift id, or the contribution's `{potId}-{sender}` id. */
  id: string;
  kind: "gift" | "pot";
  /** Pot the contribution sits in; required to refund a pot position. */
  potId?: string;
  token: Address;
  /** Token decimals from the escrow/indexer registry; formats rawAmount into shares when known. */
  tokenDecimals?: number;
  rawAmount: bigint;
  /** Raw 8-decimal deposit cost basis. */
  costBasisUSD: bigint;
  status: "PENDING" | "CLAIMED";
  /** Claim window close, seconds since epoch. */
  expiry: bigint;
}

export interface PortfolioTableProps {
  /** Wall-clock seconds used to gate the refund action. */
  now: number;
  positions: Position[];
  /** Called with the row when its refund button is pressed; omit to hide refunds. */
  onRefund?: (position: Position) => void;
  /** Optional deployment sheet override for resolving tokenized stocks in tests. */
  sheet?: DeploymentSheet;
}

/** Raw 8-decimal cost basis → USD number. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

/** Claim window closed and the position never settled: only sender-refundable. */
function refundable(position: Position, now: number): boolean {
  return position.status === "PENDING" && now >= Number(position.expiry);
}

function TokenLabel({ token, stock }: { token: Address; stock?: ResolvedStock }) {
  const full = checksumAddress(token);
  if (stock) {
    return (
      <span className="inline-flex items-center gap-2.5" title={full}>
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-white ring-2 ring-ink">
          <TokenIcon token={{ symbol: stock.symbol, iconUrl: stock.logo }} size={18} />
        </span>
        <span className="flex flex-col leading-tight">
          <span className="font-sans text-[13.5px] font-bold text-ink">{stock.cleanName}</span>
          <span className="font-mono text-[11.5px] font-medium text-muted-foreground">{stock.symbol}</span>
        </span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-2" title={full}>
      <span className="grid size-7 shrink-0 place-items-center rounded-full ring-2 ring-ink">
        <TokenIcon token={{ symbol: token.slice(2, 4).toUpperCase() || "?" }} size={28} />
      </span>
      <span className="font-mono text-[12.5px]">{truncateAddress(full)}</span>
    </span>
  );
}

/**
 * The dashboard's positions table with its totals row.
 * @param now Current wall-clock seconds; refund actions compare against it.
 * @param positions Open positions — refunded ones are excluded upstream so
 *        the totals stay an honest sum of the rendered rows.
 * @param onRefund Wallet-callback firing `refundExpiredGift` or
 *        `refundContribution` for the pressed row.
 */
export default function PortfolioTable({ now, positions, onRefund, sheet }: PortfolioTableProps) {
  const total = positions.reduce((sum, p) => sum + p.costBasisUSD, 0n);
  return (
    <table className="w-full min-w-[40rem] border-separate border-spacing-y-1.5 text-left text-[14px]">
      <thead className="font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase [&_th]:px-3 [&_th]:pb-1 [&_th]:font-medium">
        <tr>
          <th>kind</th>
          <th>token</th>
          <th>amount</th>
          <th>value</th>
          <th>status</th>
          <th>expiry</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {positions.map((p) => {
          const stock = findStockByAddress(p.token, sheet);
          const amountText =
            p.tokenDecimals !== undefined
              ? `${formatAmount(p.rawAmount, p.tokenDecimals)}${stock ? ` ${stock.symbol}` : ""}`
              : p.rawAmount.toString();
          return (
            <tr key={p.id} className="bg-paper [&>td]:px-3 [&>td]:py-3 [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl">
              <td>
                <span className={p.kind === "pot" ? "rounded-full bg-lilac px-2.5 py-1 text-[12px] font-bold" : "rounded-full bg-pink-50 px-2.5 py-1 text-[12px] font-bold text-pink-700"}>
                  {p.kind}
                </span>
              </td>
              <td className="whitespace-nowrap">
                {p.kind === "pot" && p.potId ? (
                  <Link href={`/claim/pot/${p.potId}`} className="inline-flex items-center font-semibold text-pink-700 underline decoration-2 underline-offset-2">
                    <TokenLabel token={p.token} stock={stock} />
                  </Link>
                ) : (
                  <TokenLabel token={p.token} stock={stock} />
                )}
              </td>
              <td className="font-mono text-[13px] whitespace-nowrap tabular">{amountText}</td>
              <td className="display text-[17px] tabular">{formatUSD(usd(p.costBasisUSD))}</td>
              <td>
                <span className={p.status === "CLAIMED" ? "rounded-full bg-gain-50 px-2.5 py-1 text-[12px] font-bold text-gain" : "rounded-full bg-yellow-200 px-2.5 py-1 text-[12px] font-bold"}>
                  {p.status.toLowerCase()}
                </span>
              </td>
              <td className="font-mono text-[12.5px]">{new Date(Number(p.expiry) * 1000).toISOString().slice(0, 10)}</td>
              <td>
                {onRefund && refundable(p, now) && (
                  <button type="button" className="cursor-pointer rounded-full bg-orange px-4 py-1.5 text-[13px] font-bold text-ink transition-transform active:scale-[0.97]" onClick={() => onRefund(p)}>
                    Refund
                  </button>
                )}
              </td>
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="bg-ink text-paper [&>td]:px-3 [&>td]:py-3.5 [&>td:first-child]:rounded-l-2xl [&>td:last-child]:rounded-r-2xl">
          <td colSpan={3} className="font-bold">Total value</td>
          <td className="display text-[19px] text-yellow tabular">{formatUSD(usd(total))}</td>
          <td colSpan={3}>
            <small className="text-[12px] text-on-ink-muted">deposit cost basis</small>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
