"use client";
// Creator dashboard: Saweria/SociaBuzz-style creator hub with platform-only
// okkots username registration, live portfolio stats, OBS overlay widget,
// quick gift link preview, and connected wallet escrow positions.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

import { Eye } from "../../components/brand/brand";
import { OverlayWidgetCard } from "../../components/dashboard/OverlayWidgetCard";
import { PositionsSection } from "../../components/dashboard/PositionsSection";
import { QuickGiftLinkCard } from "../../components/dashboard/QuickGiftLinkCard";
import { StatsGrid, type DashboardDataState } from "../../components/dashboard/StatsGrid";
import { UsernameCard } from "../../components/dashboard/UsernameCard";
import { SiteHeader } from "../../components/landing/site-header";
import { type Position } from "../../components/PortfolioTable";
import { type Address, getEscrowAddress } from "../../lib/chain";
import {
  type Portfolio,
  encodeRefundContribution,
  encodeRefundExpiredGift,
  readPortfolio,
} from "../../lib/escrow";
import { OKKOTS_PLATFORM, type CreatorProfile } from "../../lib/registry";
import { useSession } from "../../lib/session";
import { handleHash } from "../../lib/voucher";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * Deepest revert reason in a wallet error chain — MetaMask and EIP-1193
 * providers nest the node's revert text under `error`/`data`/`reason` —
 * so a failed refund names the contract's revert instead of a generic
 * "transaction failed".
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

function Dashboard() {
  const searchParams = useSearchParams();
  const session = useSession();
  const urlPlatform = searchParams.get("platform");
  const urlHandle = searchParams.get("handle");
  const [registeredProfile, setRegisteredProfile] = useState<CreatorProfile | null>(null);

  const platform = registeredProfile
    ? OKKOTS_PLATFORM
    : session.mode === "privy"
      ? session.user?.platform
      : urlPlatform ?? undefined;
  const handle = registeredProfile
    ? registeredProfile.handle
    : session.mode === "privy"
      ? session.user?.handle
      : urlHandle ?? undefined;
  const hash = platform && handle ? handleHash(platform, handle) : undefined;
  const indexerConfigured = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);

  const [state, setState] = useState<DashboardDataState>("loading");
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

  const creatorHandle = registeredProfile?.handle ?? handle;
  const ownerId = session.user ? `${session.user.platform}:${session.user.handle}` : undefined;

  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-6xl flex-col gap-4 px-3 pt-[5.5rem] pb-16 sm:px-4">
        <header className="relative overflow-hidden rounded-[40px] bg-ink px-6 py-10 text-paper sm:px-10 sm:py-12">
          <div className="relative z-10 flex max-w-2xl flex-col gap-4">
            <p className="font-mono text-[12px] font-medium tracking-[0.08em] text-yellow uppercase">
              {creatorHandle ? `Hey @${creatorHandle}` : "Hey there"}
            </p>
            <h1 className="display text-[clamp(2.75rem,7vw,5.25rem)] leading-[0.9] break-words text-paper">
              Creator dashboard
            </h1>
            <p className="w-fit max-w-full rounded-2xl text-[13px] font-semibold break-words">
              {session.mode === "privy" ? (
                session.user ? (
                  <span className="inline-block rounded-2xl bg-gain-50 px-3 py-2 text-gain">
                    privy session — @{session.user.handle} on {session.user.platform}
                  </span>
                ) : (
                  <span className="inline-block rounded-2xl bg-yellow px-3 py-2 text-ink">
                    privy session — log in to see your dashboard
                  </span>
                )
              ) : (
                <span className="inline-block rounded-2xl bg-yellow px-3 py-2 text-ink">
                  dev session — identity from the URL query (?platform=&amp;handle=),
                  unverified; set NEXT_PUBLIC_PRIVY_APP_ID for the real flow
                </span>
              )}
            </p>

            {session.mode === "privy" && !session.user && (
              <button
                type="button"
                className="mt-2 inline-flex h-12 w-fit cursor-pointer items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-50"
                disabled={!session.ready}
                onClick={() => void session.login()}
              >
                Log in with X or Twitch
              </button>
            )}
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -bottom-16 hidden size-[19rem] items-center justify-center gap-3 rounded-full bg-pink text-[110px] md:flex">
            <Eye size="0.95em" blinkDelay={100} />
            <Eye size="0.95em" blinkDelay={160} />
          </div>
        </header>

        {!hash && state === "error" && session.mode === "dev" && (
          <p role="alert" className="w-fit rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">
            missing platform or handle query parameter, e.g. /dashboard?platform=x&amp;handle=streamer
          </p>
        )}

        <UsernameCard
          currentHandle={registeredProfile?.handle ?? (platform === OKKOTS_PLATFORM ? handle : undefined)}
          ownerId={ownerId}
          onRegistered={(profile) => setRegisteredProfile(profile)}
        />

        <StatsGrid state={state} portfolio={portfolio} giftsSent={giftsSent} />

        {!hash && session.mode === "privy" && !error && (
          <p className="px-2 text-sm font-medium break-words text-text-secondary">
            waiting for your handle from the privy session…
          </p>
        )}
        {error && (
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">{error}</p>
        )}
        {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}

        <div className="grid gap-4 md:grid-cols-2">
          <QuickGiftLinkCard handle={creatorHandle} />
          <OverlayWidgetCard handle={creatorHandle} />
        </div>

        <PositionsSection
          wallet={wallet}
          positions={positions}
          now={Math.floor(Date.now() / 1000)}
          onConnect={connect}
          onRefund={refund}
        />
      </main>
    </>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<main className="px-6 pt-28 pb-16 font-semibold text-text-secondary">loading</main>}>
      <Dashboard />
    </Suspense>
  );
}
