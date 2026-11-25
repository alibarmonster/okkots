"use client";
// Top-gifters leaderboard (F3) for the gift page: ranks the handle's
// GifterStats rows by total deposit cost basis, loaded once on mount from
// the indexer's HTTP endpoint. Follows the repo's honest-state rule: a
// missing or failing indexer renders a visible notice, never fake zeros.
import { useEffect, useState } from "react";

import { readTopGifters, type TopGifterEntry } from "../lib/escrow";
import { formatUSD } from "../lib/format";

/** Shortened sender address, e.g. `0xaaa…0bbb`. */
function short(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export interface TopGiftersProps {
  handleHash: `0x${string}`;
}

/** "Top gifters" panel ranked by lifetime deposit cost basis. */
export default function TopGifters({ handleHash }: TopGiftersProps) {
  const [entries, setEntries] = useState<TopGifterEntry[]>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let stopped = false;
    readTopGifters(handleHash)
      .then((rows) => {
        if (!stopped) setEntries(rows);
      })
      .catch((err: unknown) => {
        if (!stopped) setError(err instanceof Error ? err.message : "indexer query failed");
      });
    return () => {
      stopped = true;
    };
  }, [handleHash]);

  if (error) {
    return (
      <p role="alert" className="break-words text-sm text-amber-600">
        leaderboard unavailable: {error}
      </p>
    );
  }
  if (!entries) return <p className="text-sm text-neutral-500">loading leaderboard…</p>;
  if (entries.length === 0) return null;

  return (
    <section aria-label="Top gifters" className="flex flex-col gap-2">
      <h2 className="text-lg font-semibold">Top gifters</h2>
      <ol className="flex flex-col gap-1">
        {entries.map((entry, i) => (
          <li key={entry.id} className="flex items-baseline justify-between gap-4 text-sm">
            <span className="break-all">
              #{i + 1} {short(entry.sender)}
              <small className="ml-2 text-neutral-500">
                {entry.giftCount} {entry.giftCount === 1 ? "gift" : "gifts"}
              </small>
            </span>
            <span className="font-medium">{formatUSD(Number(entry.costBasisUSDTotal) / 1e8)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
