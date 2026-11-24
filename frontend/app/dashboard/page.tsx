"use client";
// Creator dashboard: Saweria/SociaBuzz-style creator hub with platform-only
// okkots username registration, live portfolio stats, OBS overlay widget,
// quick gift link preview, and connected wallet escrow positions.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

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
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-5 pt-24 pb-16 sm:px-8">
        <header className="flex flex-col gap-2">
          <h1 className="break-words text-4xl font-semibold tracking-[-0.03em] text-ink">
            Creator dashboard
          </h1>
          <p className="text-sm break-words">
            {session.mode === "privy" ? (
              session.user ? (
                <span className="text-emerald-600">
                  privy session — @{session.user.handle} on {session.user.platform}
                </span>
              ) : (
                <span className="text-amber-600">privy session — log in to see your dashboard</span>
              )
            ) : (
              <span className="text-amber-600">
                dev session — identity from the URL query (?platform=&amp;handle=),
                unverified; set NEXT_PUBLIC_PRIVY_APP_ID for the real flow
              </span>
            )}
          </p>
        </header>

        {session.mode === "privy" && !session.user && (
          <button
            type="button"
            className="w-fit cursor-pointer rounded-full bg-emerald-600 px-5 py-2 text-sm font-semibold text-white disabled:opacity-50"
            disabled={!session.ready}
            onClick={() => void session.login()}
          >
            Log in with X or Twitch
          </button>
        )}

        {!hash && state === "error" && session.mode === "dev" && (
          <p role="alert" className="break-words text-sm text-red-600">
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
          <p className="break-words text-sm text-muted-foreground">
            waiting for your handle from the privy session…
          </p>
        )}
        {error && (
          <p role="alert" className="break-words text-sm text-red-600">{error}</p>
        )}
        {txHash && <p className="break-all text-sm text-emerald-600">Sent: {txHash}</p>}

        <div className="grid gap-6 md:grid-cols-2">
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
    <Suspense fallback={<main className="px-6 pt-24 pb-16">loading</main>}>
      <Dashboard />
    </Suspense>
  );
}
