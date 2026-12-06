"use client";

import Link from "next/link";
import { ArrowRight, CheckCircle2 } from "lucide-react";

import type { Address } from "../../lib/chain";
import { formatUSD } from "../../lib/format";
import { SectionHeading } from "./SectionHeading";

export interface IncomingGiftRow {
  id: string;
  status: "PENDING" | "CLAIMED" | "REFUNDED";
  sender: string;
  token: Address;
  rawAmount: bigint;
  costBasisUSD: bigint;
  cardTheme: string;
  message: string;
  nftTokenId?: string;
  /** Seconds; a TIME gift cannot be claimed before it. */
  unlockTimestamp: bigint;
  /** Seconds; the escrow refuses claims from this moment on. */
  expiryTimestamp: bigint;
}

/**
 * Whether the creator can claim `gift` right now: still pending, past its
 * unlock time and before its expiry (the escrow reverts `Expired` at or
 * after expiry, so such a gift must not offer a Claim action).
 * @param nowSeconds Current unix time in seconds.
 */
export function isClaimable(gift: IncomingGiftRow, nowSeconds: number): boolean {
  const now = BigInt(nowSeconds);
  return gift.status === "PENDING" && now >= gift.unlockTimestamp && now < gift.expiryTimestamp;
}

function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

function statusPillClass(status: IncomingGiftRow["status"]): string {
  if (status === "CLAIMED") return "bg-gain-50 text-gain";
  if (status === "REFUNDED") return "bg-paper-2 text-muted-foreground";
  return "bg-pink-50 text-pink-700";
}

export interface IncomingGiftsSectionProps {
  gifts: IncomingGiftRow[];
  /** Show compact Recent gifts list (overview) or full list (gifts tab). */
  mode?: "overview" | "full";
  /** Which subsection to render; defaults to both stacked. */
  part?: "attention" | "recent" | "both";
  onViewAll?: () => void;
  /** Unix seconds used to decide which gifts are claimable; defaults to now. */
  now?: number;
  /** Set when the incoming gifts read failed, so the empty state never claims "all caught up". */
  error?: string;
}

/**
 * Actionable incoming gift queue ("Needs your attention") and hairline activity
 * feed ("Recent gifts"), modelled after jagomoko's Studio overview.
 */
export function IncomingGiftsSection({
  gifts,
  mode = "overview",
  part = "both",
  onViewAll,
  now = Math.floor(Date.now() / 1000),
  error,
}: IncomingGiftsSectionProps) {
  const pending = gifts.filter((g) => isClaimable(g, now));
  const errorNotice = error ? (
    <p role="alert" className="rounded-[28px] bg-pink-50 p-5 text-sm break-words text-loss">
      Couldn&rsquo;t load incoming gifts: {error}
    </p>
  ) : null;
  const visible = mode === "overview" ? gifts.slice(0, 6) : gifts;
  const showAttention = part === "attention" || part === "both";
  const showRecent = part === "recent" || part === "both";

  return (
    <div className="space-y-8">
      {showAttention && (
        <section aria-labelledby="attention">
          <SectionHeading
            id="attention"
            title="Needs your attention"
            meta={pending.length > 0 ? `${pending.length}` : undefined}
          />
          {errorNotice ?? (pending.length > 0 ? (
            <div className="rounded-[28px] bg-card">
              <ul className="divide-y divide-line">
                {pending.map((g) => (
                  <li
                    key={g.id}
                    className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <p className="text-ink">
                        <span className="font-mono font-medium">{shortAddress(g.sender)}</span> sent{" "}
                        <span className="font-mono font-semibold tabular">
                          {formatUSD(usd(g.costBasisUSD))}
                        </span>
                        {g.cardTheme ? (
                          <span className="ml-2 rounded-full bg-lilac px-2 py-0.5 font-mono text-[11px] text-text-secondary">
                            {g.cardTheme}
                          </span>
                        ) : null}
                      </p>
                      {g.message ? (
                        <p className="line-clamp-1 text-xs text-muted-foreground">
                          &ldquo;{g.message}&rdquo;
                        </p>
                      ) : null}
                    </div>

                    <Link
                      href={`/claim/${g.id}`}
                      className="inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-pink px-5 text-[13px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97]"
                    >
                      Claim
                      <ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex items-center gap-3 rounded-[28px] bg-card p-5 text-sm font-medium text-text-secondary">
              <CheckCircle2 className="size-4 shrink-0 text-gain" aria-hidden="true" />
              <span>
                You&rsquo;re all caught up. Share your gift link or add your stream overlay in OBS to
                receive tokenized stocks.
              </span>
            </div>
          ))}
        </section>
      )}

      <section aria-labelledby="recent-gifts" hidden={!showRecent}>
        {showRecent && (
          <>
            <SectionHeading
              id="recent-gifts"
              title="Recent gifts"
              meta={gifts.length > 0 ? `${gifts.length}` : undefined}
              action={
                mode === "overview" && onViewAll && gifts.length > 6 ? (
                  <button
                    type="button"
                    onClick={onViewAll}
                    className="cursor-pointer text-xs text-muted-foreground underline decoration-line underline-offset-4 hover:text-ink"
                  >
                    View all
                  </button>
                ) : undefined
              }
            />

            {errorNotice ?? (
            <div className="rounded-[28px] bg-card px-5">
              {visible.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">No gifts received yet.</p>
              ) : (
                <ul className="divide-y divide-line" aria-label="Recent incoming gifts">
                  {visible.map((g) => (
                    <li key={g.id} className="flex items-start gap-3 py-3 text-sm">
                      <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-yellow font-mono text-[11px] font-bold text-ink">
                        {g.sender.slice(2, 4).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-text-secondary">
                          <span className="font-mono font-medium text-ink">{shortAddress(g.sender)}</span>{" "}
                          gifted{" "}
                          <span className="font-mono font-medium text-ink tabular">
                            {formatUSD(usd(g.costBasisUSD))}
                          </span>
                        </p>
                        {g.message ? (
                          <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
                            &ldquo;{g.message}&rdquo;
                          </p>
                        ) : null}
                        <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-[11px] text-muted-foreground">
                          <span className={`rounded-full px-2.5 py-0.5 font-semibold ${statusPillClass(g.status)}`}>
                            {g.status.toLowerCase()}
                          </span>
                          {g.cardTheme ? <span>#{g.cardTheme}</span> : null}
                        </div>
                      </div>
                      <div className="shrink-0">
                        {isClaimable(g, now) ? (
                          <Link
                            href={`/claim/${g.id}`}
                            className="inline-flex h-8 items-center rounded-full bg-paper-2 px-3.5 text-xs font-bold text-ink transition-colors hover:bg-yellow"
                          >
                            Claim
                          </Link>
                        ) : g.status === "CLAIMED" && g.nftTokenId ? (
                          <Link
                            href={`/receipt/${g.nftTokenId}`}
                            className="inline-flex h-8 items-center rounded-full bg-paper-2 px-3.5 text-xs font-bold text-ink transition-colors hover:bg-yellow"
                          >
                            Receipt
                          </Link>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            )}
          </>
        )}
      </section>
    </div>
  );
}
