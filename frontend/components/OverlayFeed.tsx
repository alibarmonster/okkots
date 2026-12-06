"use client";
// OBS overlay feed per Task 33: one Envio GraphQL subscription over the
// indexer's WebSocket (NEXT_PUBLIC_INDEXER_WS) carrying every gift for
// the routed handle. Figures shown: total value, pending vs claimed as
// separate figures, the top gifter and the last five gifts. The socket
// reconnects with capped doubling backoff, and the states OBS must never
// see blank (connecting, reconnecting, missing indexer, subscription
// error) render as visible text instead. Totals sum the schema's raw
// 8-decimal cost bases: the overlay has no live feed, so it labels them
// "deposit cost basis" rather than presenting them as market value.
import { useEffect, useRef, useState } from "react";

import { formatUSD } from "../lib/format";

/** Gift lifecycle words as the indexer's GraphQL enum delivers them. */
type GiftStatus = "PENDING" | "CLAIMED" | "REFUNDED";

/** One GiftEntity row from the subscription; BigInt fields arrive as JSON strings. */
interface OverlayGift {
  id: string;
  status: GiftStatus;
  sender: string;
  costBasisUSD: string;
  cardTheme: string;
  message: string;
}

/** One GifterStats leaderboard row (F3); BigInt fields arrive as strings. */
interface OverlayStats {
  id: string;
  sender: string;
  giftCount: number;
  costBasisUSDTotal: string;
}

/** Props: routed identity plus its HandleLib hash used as the filter. */
export interface OverlayFeedProps {
  platform: string;
  handle: string;
  handleHash: `0x${string}`;
}

/** Connection state; everything but "live" renders a visible notice. */
type ConnStatus = "connecting" | "live" | "reconnecting" | "error";

/** One live gift alert (F5), auto-dismissed after ALERT_TTL_MS. */
interface GiftAlert {
  id: string;
  sender: string;
  costBasisUSD: string;
  cardTheme: string;
  message: string;
}

/** How long a new-gift alert stays on stream. */
const ALERT_TTL_MS = 6000;

/** First retry delay for a dropped socket, doubling per attempt. */
const RETRY_BASE_MS = 500;
/** Backoff ceiling: a down indexer is retried at most every 8 s. */
const RETRY_MAX_MS = 8000;

/**
 * Subscription over the handle's gifts, in the Envio WebSocket protocol's
 * `start-subscription` payload shape.
 */
function subscriptionQuery(hash: `0x${string}`): string {
  return `subscription {
  GiftEntity(filter: { handleHash: { equal: "${hash}" } }) {
    id status sender costBasisUSD cardTheme message
  }
  GifterStats(filter: { handleHash: { equal: "${hash}" } }) {
    id sender giftCount costBasisUSDTotal
  }
}`;
}

/** Raw 8-decimal cost basis → USD number. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

/** Sum of the cost bases carried by gifts in one status. */
function sumBasis(gifts: OverlayGift[], status: GiftStatus): bigint {
  return gifts
    .filter((g) => g.status === status)
    .reduce((sum, g) => sum + BigInt(g.costBasisUSD), 0n);
}

/**
 * Sender with the most unrefunded gifts; a tie keeps the first seen.
 * @returns Undefined while no unrefunded gift has arrived.
 */
function topGifter(gifts: OverlayGift[]): { sender: string; count: number } | undefined {
  const counts = new Map<string, number>();
  for (const g of gifts) {
    if (g.status === "REFUNDED") continue;
    counts.set(g.sender, (counts.get(g.sender) ?? 0) + 1);
  }
  let best: { sender: string; count: number } | undefined;
  for (const [sender, count] of counts) {
    if (!best || count > best.count) best = { sender, count };
  }
  return best;
}

/** Shortened sender address, e.g. `0xaaa…0bbb`. */
function short(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** Envio WS frames the feed consumes; `data` shapes are all optional. */
interface SocketMessage {
  type?: string;
  payload?: {
    data?: {
      GiftEntity?: OverlayGift[] | OverlayGift;
      GifterStats?: OverlayStats[] | OverlayStats;
    };
    errors?: { message: string }[];
  };
}

/**
 * Live portfolio panel one OBS browser source shows.
 * @param platform Verbatim platform name for the header.
 * @param handle Display handle (may carry emoji) for the header.
 * @param handleHash HandleLib identity filtering the subscription.
 */
export default function OverlayFeed({ platform, handle, handleHash }: OverlayFeedProps) {
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [error, setError] = useState<string>();
  const [gifts, setGifts] = useState<OverlayGift[]>([]);
  const [stats, setStats] = useState<OverlayStats[]>([]);
  const [alerts, setAlerts] = useState<GiftAlert[]>([]);
  const giftsRef = useRef(new Map<string, OverlayGift>());
  const statsRef = useRef(new Map<string, OverlayStats>());
  // the first frame is the indexer's history replay: those gifts are the
  // existing portfolio, not live moments, so they never alert (F5)
  const historyLoadedRef = useRef(false);
  const alertTimersRef = useRef(new Map<string, ReturnType<typeof setTimeout>>());

  const endpoint = process.env.NEXT_PUBLIC_INDEXER_WS;

  useEffect(() => {
    if (!endpoint) return;
    let stopped = false;
    let attempt = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let socket: WebSocket | undefined;

    const connect = () => {
      socket = new WebSocket(endpoint);
      socket.onopen = () =>
        socket!.send(
          JSON.stringify({ type: "start-subscription", payload: { query: subscriptionQuery(handleHash) } }),
        );
      socket.onmessage = (event) => {
        const message = JSON.parse(event.data as string) as SocketMessage;
        if (message.type === "error") {
          setError(message.payload?.errors?.[0]?.message ?? "subscription rejected");
          setStatus("error");
          return;
        }
        if (message.type !== "next") return;
        const row = message.payload?.data?.GiftEntity;
        const statsRow = message.payload?.data?.GifterStats;
        if (!row && !statsRow) return;
        if (row) {
          const fresh: GiftAlert[] = [];
          for (const g of Array.isArray(row) ? row : [row]) {
            if (historyLoadedRef.current && !giftsRef.current.has(g.id)) {
              fresh.push({
                id: g.id,
                sender: g.sender,
                costBasisUSD: g.costBasisUSD,
                cardTheme: g.cardTheme,
                message: g.message,
              });
            }
            giftsRef.current.set(g.id, g);
          }
          if (fresh.length > 0) {
            setAlerts((current) => [...current, ...fresh]);
            for (const alert of fresh) {
              alertTimersRef.current.set(
                alert.id,
                setTimeout(() => {
                  alertTimersRef.current.delete(alert.id);
                  setAlerts((current) => current.filter((a) => a.id !== alert.id));
                }, ALERT_TTL_MS),
              );
            }
          }
          setGifts([...giftsRef.current.values()]);
        }
        if (statsRow) {
          for (const s of Array.isArray(statsRow) ? statsRow : [statsRow]) statsRef.current.set(s.id, s);
          setStats([...statsRef.current.values()]);
        }
        historyLoadedRef.current = true;
        attempt = 0;
        setStatus("live");
      };
      socket.onclose = () => {
        if (stopped) return;
        setStatus("reconnecting");
        timer = setTimeout(connect, Math.min(RETRY_BASE_MS * 2 ** attempt, RETRY_MAX_MS));
        attempt += 1;
      };
      socket.onerror = () => socket?.close();
    };

    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      for (const alertTimer of alertTimersRef.current.values()) clearTimeout(alertTimer);
      alertTimersRef.current.clear();
      socket?.close();
    };
  }, [endpoint, handleHash]);

  const pending = sumBasis(gifts, "PENDING");
  const claimed = sumBasis(gifts, "CLAIMED");
  const top = topGifter(gifts);
  const lastFive = gifts.slice(-5).reverse();
  // F3 leaderboard: ranked by total deposit cost basis, top three
  const leaderboard = stats
    .slice()
    .sort((a, b) =>
      BigInt(a.costBasisUSDTotal) < BigInt(b.costBasisUSDTotal)
        ? 1
        : BigInt(a.costBasisUSDTotal) > BigInt(b.costBasisUSDTotal)
          ? -1
          : 0,
    )
    .slice(0, 3);

  return (
    <main className="flex h-full w-full flex-col items-start gap-5 p-10 text-3xl font-bold text-ink">
      {!endpoint && (
        <p role="alert" className="max-w-full rounded-3xl bg-yellow px-6 py-4 break-words">
          indexer not configured: set NEXT_PUBLIC_INDEXER_WS — no live portfolio to show
        </p>
      )}
      {status === "connecting" && <p role="status" className="rounded-full bg-card px-6 py-3">connecting</p>}
      {status === "reconnecting" && (
        <p role="status" className="rounded-3xl bg-card px-6 py-3">reconnecting — indexer socket dropped, retrying</p>
      )}
      {status === "error" && (
        <p role="alert" className="max-w-full rounded-3xl bg-pink-50 px-6 py-4 break-words text-loss">indexer error: {error}</p>
      )}
      <h1 className="display -rotate-1 rounded-[28px] bg-ink px-7 py-4 text-5xl break-words text-paper">@{handle} on {platform}</h1>
      {alerts.map((alert) => (
        <aside
          key={alert.id}
          role="alert"
          className="pop-in w-fit max-w-full rounded-[32px] bg-pink px-8 py-5 text-white"
        >
          <p className="display text-4xl break-words">
            New gift {short(alert.sender)} — {formatUSD(usd(BigInt(alert.costBasisUSD)))}
          </p>
          <p className="mt-1 text-xl font-semibold break-words text-white">
            {alert.cardTheme} — {alert.message}
          </p>
        </aside>
      ))}
      {gifts.length > 0 && (
        <>
          <p className="rounded-[32px] bg-yellow px-8 py-5">
            Total value <span className="display text-5xl">{formatUSD(usd(pending + claimed))}</span>
            <small className="ml-2 text-lg font-semibold text-ink/80">deposit cost basis</small>
          </p>
          <div className="flex gap-4">
            <figure className="rounded-[28px] bg-lilac px-7 py-4">
              <figcaption className="font-mono text-lg font-medium">pending</figcaption>
              <span className="display text-4xl">{formatUSD(usd(pending))}</span>
            </figure>
            <figure className="rounded-[28px] bg-sky px-7 py-4">
              <figcaption className="font-mono text-lg font-medium">claimed</figcaption>
              <span className="display text-4xl">{formatUSD(usd(claimed))}</span>
            </figure>
          </div>
          {leaderboard.length > 0 ? (
            <ol aria-label="Top gifters" className="flex flex-col gap-2 text-2xl font-bold">
              {leaderboard.map((entry, i) => (
                <li key={entry.id} className="w-fit rounded-full bg-card px-6 py-2.5 break-all">
                  #{i + 1} {short(entry.sender)} — {formatUSD(Number(BigInt(entry.costBasisUSDTotal)) / 1e8)}
                  <small className="ml-2 text-lg font-semibold text-text-secondary">
                    {entry.giftCount} {entry.giftCount === 1 ? "gift" : "gifts"}
                  </small>
                </li>
              ))}
            </ol>
          ) : (
            top && (
              <p className="rounded-full bg-card px-6 py-2.5 break-all">
                Top gifter {short(top.sender)} — {top.count} {top.count === 1 ? "gift" : "gifts"}
              </p>
            )
          )}
          <ol className="flex flex-col gap-2 text-2xl font-semibold">
            {lastFive.map((g) => (
              <li key={g.id} className="w-fit max-w-full rounded-[24px] rounded-bl-md bg-card px-6 py-3 break-words">
                {g.cardTheme} — {g.message}
              </li>
            ))}
          </ol>
        </>
      )}
    </main>
  );
}
