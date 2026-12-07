"use client";
// Creator studio: modelled after jagomoko's StudioShell + StudioOverview,
// streamlined for tokenized stock gifting without guilds, quests, battles,
// or treasury mechanics.
import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { getAddress } from "viem";

import {
  IncomingGiftsSection,
  isClaimable,
  type IncomingGiftRow,
} from "../../components/dashboard/IncomingGiftsSection";
import { OverlayWidgetCard } from "../../components/dashboard/OverlayWidgetCard";
import { PositionsSection } from "../../components/dashboard/PositionsSection";
import { QuickGiftLinkCard } from "../../components/dashboard/QuickGiftLinkCard";
import { StatsGrid, type DashboardDataState } from "../../components/dashboard/StatsGrid";
import { StudioShell, type StudioTab } from "../../components/dashboard/StudioShell";
import { UsernameCard } from "../../components/dashboard/UsernameCard";
import { type Position } from "../../components/PortfolioTable";
import { type Address, getEscrowAddress } from "../../lib/chain";
import {
  type Portfolio,
  encodeRefundContribution,
  encodeRefundExpiredGift,
  readPortfolio,
} from "../../lib/escrow";
import { indexerQuery, toBigInt } from "../../lib/indexer";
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

/** One row of each root the positions query reads; `numeric` fields arrive as strings or numbers. */
interface PositionsQueryResult {
  giftsSent: { id: string; status: "PENDING" | "CLAIMED" | "REFUNDED"; token: string; rawAmount: string | number; costBasisUSD: string | number; expiryTimestamp: string | number }[];
  contributions: { id: string; potId: string; amount: string | number; costBasisUSD: string | number; refunded: boolean }[];
  pots: { id: string; expiry: string | number; token: string }[];
}

/** Incoming gift rows; `numeric` fields arrive as strings or numbers. */
interface IncomingGiftsQueryResult {
  GiftEntity: {
    id: string;
    status: "PENDING" | "CLAIMED" | "REFUNDED";
    sender: string;
    token: string;
    rawAmount: string | number;
    costBasisUSD: string | number;
    cardTheme: string;
    message: string;
    nftTokenId?: string | number | null;
    unlockTimestamp: string | number;
    expiryTimestamp: string | number;
  }[];
}

/** Most incoming gifts one dashboard load reads. */
const INCOMING_GIFTS_LIMIT = 100;

const POSITIONS_QUERY = `
  query Dashboard($sender: String!, $handleHash: String!) {
    giftsSent: GiftEntity(where: { sender: { _eq: $sender }, handleHash: { _eq: $handleHash } }) {
      id status token rawAmount costBasisUSD expiryTimestamp
    }
    contributions: ContributionEntity(where: { contributor: { _eq: $sender } }) {
      id potId amount costBasisUSD refunded
    }
    pots: PotEntity(where: { handleHash: { _eq: $handleHash } }) {
      id expiry token
    }
  }
`;

// GiftEntity has no creation time. Expiry is the unlock time plus a fixed
// claim window, so ordering by expiry orders by unlock time: the closest
// stand-in for "most recent" the indexer offers today.
const INCOMING_GIFTS_QUERY = `
  query IncomingGifts($handleHash: String!, $limit: Int!) {
    GiftEntity(
      where: { handleHash: { _eq: $handleHash } }
      order_by: { expiryTimestamp: desc }
      limit: $limit
    ) {
      id status sender token rawAmount costBasisUSD cardTheme message nftTokenId
      unlockTimestamp expiryTimestamp
    }
  }
`;

async function fetchPositions(sender: Address, hash: `0x${string}`): Promise<{ positions: Position[]; giftsSent: number }> {
  const data = await indexerQuery<PositionsQueryResult>(POSITIONS_QUERY, {
    // Envio stores addresses checksummed; wallets report lowercase
    sender: getAddress(sender),
    handleHash: hash,
  });
  const gifts: Position[] = data.giftsSent
    .filter((g) => g.status !== "REFUNDED")
    .map((g) => ({
      id: g.id,
      kind: "gift" as const,
      token: g.token as Address,
      rawAmount: toBigInt(g.rawAmount),
      costBasisUSD: toBigInt(g.costBasisUSD),
      status: g.status === "CLAIMED" ? ("CLAIMED" as const) : ("PENDING" as const),
      expiry: toBigInt(g.expiryTimestamp),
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
        rawAmount: toBigInt(c.amount),
        costBasisUSD: toBigInt(c.costBasisUSD),
        status: "PENDING" as const,
        expiry: toBigInt(pot.expiry),
      };
    });
  return { positions: [...gifts, ...stakes], giftsSent: data.giftsSent.length };
}

/**
 * Fetches incoming gifts for `hash`, newest first.
 * @throws Error when the indexer read fails, so the studio can say so
 *   instead of showing an empty "all caught up" queue.
 */
async function fetchIncomingGifts(hash: `0x${string}`): Promise<IncomingGiftRow[]> {
  const data = await indexerQuery<IncomingGiftsQueryResult>(INCOMING_GIFTS_QUERY, {
    handleHash: hash,
    limit: INCOMING_GIFTS_LIMIT,
  });
  return data.GiftEntity.map((g) => ({
    id: g.id,
    status: g.status,
    sender: g.sender,
    token: g.token as Address,
    rawAmount: toBigInt(g.rawAmount),
    costBasisUSD: toBigInt(g.costBasisUSD),
    cardTheme: g.cardTheme,
    message: g.message,
    nftTokenId: g.nftTokenId == null ? undefined : String(g.nftTokenId),
    unlockTimestamp: toBigInt(g.unlockTimestamp),
    expiryTimestamp: toBigInt(g.expiryTimestamp),
  }));
}

function Dashboard() {
  const searchParams = useSearchParams();
  const session = useSession();
  const urlPlatform = searchParams.get("platform");
  const urlHandle = searchParams.get("handle");
  const [registeredProfile, setRegisteredProfile] = useState<CreatorProfile | null>(null);
  const [activeTab, setActiveTab] = useState<StudioTab>("overview");

  const platform = registeredProfile
    ? OKKOTS_PLATFORM
    : session.mode === "privy"
      ? session.user?.username ? OKKOTS_PLATFORM : undefined
      : (urlPlatform ?? undefined);
  const handle = registeredProfile
    ? registeredProfile.handle
    : session.mode === "privy"
      ? session.user?.username
      : (urlHandle ?? undefined);
  const hash = platform && handle ? handleHash(platform, handle) : undefined;
  const indexerConfigured = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);

  const [state, setState] = useState<DashboardDataState>("loading");
  const [portfolio, setPortfolio] = useState<Portfolio>();
  const [incomingGifts, setIncomingGifts] = useState<IncomingGiftRow[]>([]);
  const [incomingError, setIncomingError] = useState<string>();
  const [wallet, setWallet] = useState<Address>();
  const [positions, setPositions] = useState<Position[]>();
  const [giftsSent, setGiftsSent] = useState<number>();
  const [error, setError] = useState<string>();
  const [txHash, setTxHash] = useState<`0x${string}`>();

  useEffect(() => {
    if (!indexerConfigured) {
      setState("unconfigured");
      setIncomingGifts([]);
      return;
    }
    if (!hash) {
      setState("error");
      setError(undefined);
      setIncomingGifts([]);
      return;
    }
    let cancelled = false;
    setState("loading");
    setError(undefined);
    // a new identity must not keep showing the previous one's gifts and Claim links
    setIncomingGifts([]);
    setIncomingError(undefined);
    readPortfolio(hash)
      .then((p) => {
        if (cancelled) return;
        setPortfolio(p);
        setState("live");
      })
      .catch((e) => {
        if (cancelled) return;
        setError(errorMessage(e));
        setState("error");
      });
    fetchIncomingGifts(hash)
      .then((rows) => {
        if (!cancelled) setIncomingGifts(rows);
      })
      .catch((e) => {
        if (!cancelled) setIncomingError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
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
      const data =
        position.kind === "gift"
          ? encodeRefundExpiredGift(position.id as `0x${string}`)
          : encodeRefundContribution(position.potId as `0x${string}`, wallet);
      const hashResult = (await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [{ from: wallet, to: getEscrowAddress(), data }],
      })) as `0x${string}`;
      setTxHash(hashResult);
    } catch (e) {
      setError(revertReason(e));
    }
  }

  const creatorHandle = registeredProfile?.handle ?? handle;
  const ownerId = session.user?.wallet;
  const now = Math.floor(Date.now() / 1000);
  const pendingCount = incomingGifts.filter((g) => isClaimable(g, now)).length;
  const creatorHref =
    registeredProfile || platform === OKKOTS_PLATFORM
      ? `/${creatorHandle ?? "alice"}`
      : platform && creatorHandle
        ? `/gift/${platform}/${creatorHandle}`
        : "/";

  return (
    <StudioShell
      activeTab={activeTab}
      onTabChange={setActiveTab}
      handle={creatorHandle}
      creatorHref={creatorHref}
      pendingCount={pendingCount}
      session={session}
      wallet={wallet}
    >
      <div className="space-y-8">
        <header className="space-y-1.5">
          <h1 className="display text-[clamp(2rem,4vw,2.75rem)] leading-[0.95] break-words text-ink">
            {activeTab === "overview"
              ? "Overview"
              : activeTab === "gifts"
                ? "Incoming gifts"
                : activeTab === "overlay"
                  ? "Overlay"
                  : activeTab === "positions"
                    ? "Sent & refunds"
                    : "Profile & link"}
          </h1>
          <p className="font-mono text-[12px] font-medium tracking-[0.08em] text-text-secondary uppercase">
            {creatorHandle ? `@${creatorHandle} · ${platform ?? OKKOTS_PLATFORM}` : "Creator studio"}
          </p>
          <p className="w-fit max-w-full pt-1 text-[13px] font-semibold break-words">
            {session.mode === "privy" ? (
              session.authenticated ? (
                <span className="inline-block rounded-2xl bg-gain-50 px-3 py-2 text-gain">
                  {session.user?.username ? `signed in as @${session.user.username}` : "signed in — no username yet"}
                </span>
              ) : (
                <span className="inline-block rounded-2xl bg-yellow px-3 py-2 text-ink">
                  privy session — log in to see your dashboard
                </span>
              )
            ) : (
              <span className="inline-block rounded-2xl bg-yellow px-3 py-2 text-ink">
                dev session — identity from the URL query (?platform=&amp;handle=), unverified; set
                NEXT_PUBLIC_PRIVY_APP_ID for the real flow
              </span>
            )}
          </p>
        </header>

        {session.mode === "privy" && !session.authenticated && (
          <button
            type="button"
            className="inline-flex h-12 w-fit cursor-pointer items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-50"
            disabled={!session.ready}
            onClick={() => void session.login()}
          >
            Sign in with email
          </button>
        )}

        {!hash && state === "error" && session.mode === "dev" && (
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">
            missing platform or handle query parameter, e.g. /dashboard?platform=x&amp;handle=streamer
          </p>
        )}

        {error && (
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">
            {error}
          </p>
        )}
        {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}

        {activeTab === "overview" && (
          <>
            <StatsGrid state={state} portfolio={portfolio} giftsSent={giftsSent} />

            {!hash && session.mode === "privy" && !error && (
              <p className="px-2 text-sm font-medium break-words text-text-secondary">
                waiting for your handle from the privy session…
              </p>
            )}

            <IncomingGiftsSection gifts={incomingGifts} part="attention" now={now} error={incomingError} />

            <div className="grid gap-4 lg:grid-cols-2">
              <QuickGiftLinkCard handle={creatorHandle} />
              <IncomingGiftsSection
                gifts={incomingGifts}
                part="recent"
                mode="overview"
                onViewAll={() => setActiveTab("gifts")}
                now={now}
                error={incomingError}
              />
            </div>

            <OverlayWidgetCard handle={creatorHandle} />

            <PositionsSection
              wallet={wallet}
              positions={positions}
              now={Math.floor(Date.now() / 1000)}
              onConnect={connect}
              onRefund={refund}
            />

            <UsernameCard
              currentHandle={
                registeredProfile?.handle ?? (platform === OKKOTS_PLATFORM ? handle : undefined)
              }
              ownerId={ownerId}
              onRegistered={(profile) => setRegisteredProfile(profile)}
            />
          </>
        )}

        {activeTab === "gifts" && (
          <IncomingGiftsSection gifts={incomingGifts} mode="full" now={now} error={incomingError} />
        )}

        {activeTab === "overlay" && <OverlayWidgetCard handle={creatorHandle} expanded />}

        {activeTab === "positions" && (
          <PositionsSection
            wallet={wallet}
            positions={positions}
            now={Math.floor(Date.now() / 1000)}
            onConnect={connect}
            onRefund={refund}
          />
        )}

        {activeTab === "profile" && (
          <div className="space-y-6">
            <UsernameCard
              currentHandle={
                registeredProfile?.handle ?? (platform === OKKOTS_PLATFORM ? handle : undefined)
              }
              ownerId={ownerId}
              onRegistered={(profile) => setRegisteredProfile(profile)}
            />
            <QuickGiftLinkCard handle={creatorHandle} />
          </div>
        )}
      </div>
    </StudioShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense fallback={<main className="px-6 pt-28 pb-16 font-semibold text-text-secondary">loading</main>}>
      <Dashboard />
    </Suspense>
  );
}
