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

import { type Address } from "../lib/chain";
import { formatUSD } from "../lib/format";

/** What a row is: one sent gift or one pot contribution of the wallet. */
export interface Position {
  /** Gift id, or the contribution's `{potId}-{sender}` id. */
  id: string;
  kind: "gift" | "pot";
  /** Pot the contribution sits in; required to refund a pot position. */
  potId?: string;
  token: Address;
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
  /** Called with the row when its refund button is pressed. */
  onRefund: (position: Position) => void;
}

/** Raw 8-decimal cost basis → USD number. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

/** Claim window closed and the position never settled: only sender-refundable. */
function refundable(position: Position, now: number): boolean {
  return position.status === "PENDING" && now >= Number(position.expiry);
}

/**
 * The dashboard's positions table with its totals row.
 * @param now Current wall-clock seconds; refund actions compare against it.
 * @param positions Open positions — refunded ones are excluded upstream so
 *        the totals stay an honest sum of the rendered rows.
 * @param onRefund Wallet-callback firing `refundExpiredGift` or
 *        `refundContribution` for the pressed row.
 */
export default function PortfolioTable({ now, positions, onRefund }: PortfolioTableProps) {
  const total = positions.reduce((sum, p) => sum + p.costBasisUSD, 0n);
  return (
    <table className="w-full text-left">
      <thead>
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
        {positions.map((p) => (
          <tr key={p.id}>
            <td>{p.kind}</td>
            <td className="break-all">
              {p.kind === "pot" && p.potId ? (
                <Link href={`/claim/pot/${p.potId}`} className="underline">
                  {p.token}
                </Link>
              ) : (
                p.token
              )}
            </td>
            <td>{p.rawAmount.toString()}</td>
            <td>{formatUSD(usd(p.costBasisUSD))}</td>
            <td>{p.status.toLowerCase()}</td>
            <td>{new Date(Number(p.expiry) * 1000).toISOString().slice(0, 10)}</td>
            <td>
              {refundable(p, now) && (
                <button type="button" className="rounded bg-amber-600 px-3 py-1 font-semibold" onClick={() => onRefund(p)}>
                  Refund
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <td colSpan={3} className="font-semibold">Total value</td>
          <td className="font-semibold">{formatUSD(usd(total))}</td>
          <td colSpan={3}>
            <small className="text-neutral-500">deposit cost basis</small>
          </td>
        </tr>
      </tfoot>
    </table>
  );
}
