"use client";
// Creator dashboard per Task C: identity comes from lib/session — in
// privy mode the signed-in account, in dev mode the URL's platform+handle
// query, labelled below. The data surface is explicit about what it is
// showing: a loading skeleton with the final layout while fetching, an
// "indexer not configured" notice naming the env var when
// NEXT_PUBLIC_INDEXER_HTTP is unset — never zeros pretending to be data —
// and the live portfolio plus the connected wallet's positions with
// refund actions that only exist after expiry. A failed refund surfaces
// the revert reason out of the wallet error chain, not a generic message.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import PortfolioTable, { type Position } from "../../components/PortfolioTable";
import { type Address, getEscrowAddress } from "../../lib/chain";
import {
  type Portfolio,
  encodeRefundContribution,
  encodeRefundExpiredGift,
  readPortfolio,
} from "../../lib/escrow";
import { formatUSD } from "../../lib/format";
import { useSession } from "../../lib/session";
import { handleHash } from "../../lib/voucher";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

/** What the data surface is showing; "unconfigured" is never "live with zeros". */
type DataState = "loading" | "unconfigured" | "live" | "error";

/** Raw 8-decimal cost basis → USD number. */
function usd(basis: bigint): number {
  return Number(basis) / 1e8;
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Deepest revert reason in a wallet error chain — MetaMask and EIP-1193
 * providers nest the node's revert text under `error`/`data`/`reason` —
 * so a failed refund names the contract's revert instead of a generic
 * "transaction failed".
 * @param e The rejection from `eth_sendTransaction`.
 * @returns The revert reason when the chain carries one, else the top
 *          error message.
 */
function revertReason(e: unknown): string {
  let cur: unknown = e;
  const seen = new Set<unknown>();
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const node = cur as { reason?: unknown; message?: unknown; error?: unknown; data?: unknown };
    if (typeof node.reason === "string" && node.reason) return node.reason;
    if (typeof node.message === "string" && /revert/i.test(node.message)) return node.message;
    cur = node.error ?? node.data;
  }
  return errorMessage(e);
}

/** One row of each root the positions query reads; BigInt fields arrive as strings. */
interface PositionsQueryResult {
  giftsSent: { id: string; status: "PENDING" | "CLAIMED" | "REFUNDED"; token: string; rawAmount: string; costBasisUSD: string; expiryTimestamp: string }[];
  contributions: { id: string; potId: string; amount: string; costBasisUSD: string; refunded: boolean }[];
  pots: { id: string; expiry: string; token: string }[];
}

const POSITIONS_QUERY = `
  query Dashboard($sender: String!, $handleHash: Bytes!) {
    giftsSent: GiftEntity(filter: { sender: { equal: $sender }, handleHash: { equal: $handleHash } }) {
      id status token rawAmount costBasisUSD expiryTimestamp
    }
    contributions: ContributionEntity(filter: { contributor: { equal: $sender } }) {
      id potId amount costBasisUSD refunded
    }
    pots: PotEntity(filter: { handleHash: { equal: $handleHash } }) {
      id expiry token
    }
  }
`;

/**
 * Open positions of `sender` in the routed handle: its sent gifts (minus
 * refunded ones) and its live stakes in the handle's pots.
 * @throws Error when the indexer query fails, so the page renders a
 *         notice instead of an empty table.
 */
async function fetchPositions(sender: Address, hash: `0x${string}`): Promise<{ positions: Position[]; giftsSent: number }> {
  const endpoint = process.env.NEXT_PUBLIC_INDEXER_HTTP;
  if (!endpoint) throw new Error("indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP");
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ query: POSITIONS_QUERY, variables: { sender, handleHash: hash } }),
  });
  if (!res.ok) throw new Error(`indexer query failed: HTTP ${res.status}`);
  const body = (await res.json()) as { data?: PositionsQueryResult; errors?: { message: string }[] };
  if (body.errors?.length) throw new Error(`indexer query failed: ${body.errors[0].message}`);
  const data = body.data;
  if (!data) throw new Error("indexer query failed: no data");
  const gifts: Position[] = data.giftsSent
    .filter((g) => g.status !== "REFUNDED")
    .map((g) => ({
      id: g.id,
      kind: "gift" as const,
      token: g.token as Address,
      rawAmount: BigInt(g.rawAmount),
      costBasisUSD: BigInt(g.costBasisUSD),
      status: g.status === "CLAIMED" ? ("CLAIMED" as const) : ("PENDING" as const),
      expiry: BigInt(g.expiryTimestamp),
    }));
  const potById = new Map(data.pots.map((p) => [p.id, p]));
  const stakes: Position[] = data.contributions
    .filter((c) => !c.refunded && potById.has(c.potId))
    .map((c) => {
      const pot = potById.get(c.potId)!;
      return {
        id: c.id,
        potId: c.potId,
        kind: "pot" as const,
        token: pot.token as Address,
        rawAmount: BigInt(c.amount),
        costBasisUSD: BigInt(c.costBasisUSD),
        status: "PENDING" as const,
        expiry: BigInt(pot.expiry),
      };
    });
  return { positions: [...gifts, ...stakes], giftsSent: data.giftsSent.length };
}

/** Skeleton labels in the live grid's order, so loading never shifts layout. */
const GRID_KEYS = ["portfolio value", "pending", "claimed", "gifts received", "gifts sent"];

function Dashboard() {
  const searchParams = useSearchParams();
  const session = useSession();
  const urlPlatform = searchParams.get("platform");
  const urlHandle = searchParams.get("handle");
  const platform = session.mode === "privy" ? session.user?.platform : urlPlatform ?? undefined;
  const handle = session.mode === "privy" ? session.user?.handle : urlHandle ?? undefined;
  const hash = platform && handle ? handleHash(platform, handle) : undefined;
  const indexerConfigured = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);

  const [state, setState] = useState<DataState>("loading");
  const [portfolio, setPortfolio] = useState<Portfolio>();
  const [wallet, setWallet] = useState<Address>();
  const [positions, setPositions] = useState<Position[]>();
  const [giftsSent, setGiftsSent] = useState<number>();
  const [error, setError] = useState<string>();
  const [txHash, setTxHash] = useState<`0x${string}`>();

  useEffect(() => {
    if (!indexerConfigured) {
      setState("unconfigured");
      return;
    }
    if (!hash) {
      setState("error");
      setError(undefined);
      return;
    }
    setState("loading");
    setError(undefined);
    readPortfolio(hash)
      .then((p) => {
        setPortfolio(p);
        setState("live");
      })
      .catch((e) => {
        setError(errorMessage(e));
        setState("error");
      });
  }, [hash, indexerConfigured]);

  useEffect(() => {
    if (!hash || !wallet || !indexerConfigured) return;
    fetchPositions(wallet, hash)
      .then(({ positions: rows, giftsSent: count }) => {
        setPositions(rows);
        setGiftsSent(count);
      })
      .catch((e) => setError(errorMessage(e)));
  }, [hash, wallet, indexerConfigured]);

  async function connect() {
    setError(undefined);
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
      setWallet(accounts[0]);
    } catch (e) {
      setError(revertReason(e));
    }
  }

  async function refund(position: Position) {
    setError(undefined);
    setTxHash(undefined);
    if (!wallet || !window.ethereum) return setError("no injected wallet found");
    try {
      const data = position.kind === "gift"
        ? encodeRefundExpiredGift(position.id as `0x${string}`)
        : encodeRefundContribution(position.potId as `0x${string}`, wallet);
      const hash = (await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: wallet, to: getEscrowAddress(), data }],
      })) as `0x${string}`;
      setTxHash(hash);
    } catch (e) {
      setError(revertReason(e));
    }
  }

  return (
    <main className="mx-auto flex max-w-4xl flex-col gap-4 px-6 py-16">
      <h1 className="break-words text-4xl font-bold">Creator dashboard</h1>
      <p className="text-sm break-words">
        {session.mode === "privy" ? (
          session.user ? (
            <span className="text-emerald-400">
              privy session — @{session.user.handle} on {session.user.platform}
            </span>
          ) : (
            <span className="text-amber-400">privy session — log in to see your dashboard</span>
          )
        ) : (
          <span className="text-amber-400">
            dev session — identity from the URL query (?platform=&amp;handle=),
            unverified; set NEXT_PUBLIC_PRIVY_APP_ID for the real flow
          </span>
        )}
      </p>
      {session.mode === "privy" && !session.user && (
        <button
          type="button"
          className="w-fit rounded bg-emerald-600 px-4 py-2 font-semibold disabled:opacity-50"
          disabled={!session.ready}
          onClick={() => void session.login()}
        >
          Log in with X or Twitch
        </button>
      )}
      {!hash && state === "error" && session.mode === "dev" && (
        <p role="alert" className="break-words text-red-400">
          missing platform or handle query parameter, e.g. /dashboard?platform=x&amp;handle=streamer
        </p>
      )}
      {state === "unconfigured" && (
        <p role="status" className="break-words text-amber-400">
          indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP — no live data
          is shown rather than a portfolio of zeros
        </p>
      )}
      {state === "loading" && (
        <dl className="grid grid-cols-2 gap-x-10 sm:grid-cols-5" aria-busy="true" data-testid="portfolio-skeleton">
          {GRID_KEYS.map((k) => (
            <div key={k}>
              <dt className="text-neutral-500">{k}</dt>
              <dd className="mt-1 h-6 w-24 animate-pulse rounded bg-neutral-500/30" />
            </div>
          ))}
        </dl>
      )}
      {state === "live" && portfolio && (
        <section className="flex flex-col gap-1">
          <h2 className="break-words text-2xl font-bold">
            @{portfolio.handle} on {portfolio.platform}
          </h2>
          <dl className="grid grid-cols-2 gap-x-10 sm:grid-cols-5">
            <div>
              <dt className="text-neutral-500">portfolio value</dt>
              <dd className="font-semibold">
                {formatUSD(usd(portfolio.pendingCostBasis + portfolio.claimedCostBasis))}
                <small className="ml-1 text-neutral-500">deposit cost basis</small>
              </dd>
            </div>
            <div>
              <dt className="text-neutral-500">pending</dt>
              <dd>{portfolio.pendingAmount.toString()} raw units</dd>
            </div>
            <div>
              <dt className="text-neutral-500">claimed</dt>
              <dd>{portfolio.claimedAmount.toString()} raw units</dd>
            </div>
            <div>
              <dt className="text-neutral-500">gifts received</dt>
              <dd>{portfolio.totalGifts}</dd>
            </div>
            <div>
              <dt className="text-neutral-500">gifts sent</dt>
              <dd>{giftsSent ?? "—"}</dd>
            </div>
          </dl>
        </section>
      )}
      {!hash && session.mode === "privy" && !error && (
        <p className="break-words text-neutral-500">waiting for your handle from the privy session…</p>
      )}
      {error && (
        <p role="alert" className="break-words text-red-400">{error}</p>
      )}
      {txHash && <p className="break-all text-emerald-400">Sent: {txHash}</p>}
      <button
        type="button"
        className="w-fit rounded bg-emerald-600 px-4 py-2 font-semibold"
        onClick={connect}
      >
        {wallet ? "Wallet connected" : "Connect wallet"}
      </button>
      {wallet && positions && (
        <section className="flex flex-col gap-2">
          <h2 className="text-2xl font-bold">Your positions in this handle</h2>
          <PortfolioTable now={Math.floor(Date.now() / 1000)} positions={positions} onRefund={refund} />
        </section>
      )}
    </main>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<main className="px-6 py-16">loading</main>}>
      <Dashboard />
    </Suspense>
  );
}
