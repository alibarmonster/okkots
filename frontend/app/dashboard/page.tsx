"use client";
// Creator studio: modelled after jagomoko's StudioShell + StudioOverview,
// streamlined for tokenized stock gifting without guilds, quests, battles,
// or treasury mechanics.
import { Suspense, useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { getAddress } from "viem";

import {
  IncomingGiftsSection,
  isClaimable,
  type IncomingGiftRow,
} from "../../components/dashboard/IncomingGiftsSection";
import { OverlayWidgetCard } from "../../components/dashboard/OverlayWidgetCard";
import { OnboardingCard } from "../../components/dashboard/OnboardingCard";
import { PositionsSection } from "../../components/dashboard/PositionsSection";
import { ProfileCard } from "../../components/dashboard/ProfileCard";
import { QuickGiftLinkCard } from "../../components/dashboard/QuickGiftLinkCard";
import { StatsGrid, type DashboardDataState } from "../../components/dashboard/StatsGrid";
import { StudioShell, type StudioTab } from "../../components/dashboard/StudioShell";
import { WalletCard } from "../../components/dashboard/WalletCard";
import { WishlistCard } from "../../components/dashboard/WishlistCard";
import { type Position } from "../../components/PortfolioTable";
import { type Address, getEscrowAddress } from "../../lib/chain";
import {
  type Portfolio,
  encodeRefundContribution,
  encodeRefundExpiredGift,
  readPortfolio,
  withBuilderCode,
} from "../../lib/escrow";
import { indexerQuery, toBigInt } from "../../lib/indexer";
import { OKKOTS_PLATFORM } from "../../lib/registry";
import { useSession, type Session } from "../../lib/session";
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

/** Sent gifts and contributions of one wallet, across every handle. */
interface PositionsQueryResult {
  giftsSent: {
    id: string;
    status: "PENDING" | "CLAIMED" | "REFUNDED";
    token: string;
    tokenDecimals?: number;
    rawAmount: string | number;
    costBasisUSD: string | number;
    expiryTimestamp: string | number;
  }[];
  contributions: {
    id: string;
    potId: string;
    tokenDecimals?: number;
    amount: string | number;
    costBasisUSD: string | number;
    refunded: boolean;
  }[];
}

/** Pots the wallet contributed to; `numeric` fields arrive as strings or numbers. */
interface PotsQueryResult {
  pots: { id: string; expiry: string | number; token: string; tokenDecimals?: number }[];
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
  query Positions($sender: String!) {
    giftsSent: GiftEntity(where: { sender: { _eq: $sender } }) {
      id status token tokenDecimals rawAmount costBasisUSD expiryTimestamp
    }
    contributions: ContributionEntity(where: { contributor: { _eq: $sender } }) {
      id potId tokenDecimals amount costBasisUSD refunded
    }
  }
`;

const POTS_QUERY = `
  query PositionPots($ids: [String!]!) {
    pots: PotEntity(where: { id: { _in: $ids } }) {
      id expiry token tokenDecimals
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

/**
 * Fetches everything `sender` has sent, across all handles.
 * @param sender Wallet that sent the gifts or contributed to pots.
 */
async function fetchPositions(sender: Address): Promise<{ positions: Position[]; giftsSent: number }> {
  const data = await indexerQuery<PositionsQueryResult>(POSITIONS_QUERY, {
    // Envio stores addresses checksummed; wallets report lowercase
    sender: getAddress(sender),
  });
  const gifts: Position[] = data.giftsSent
    .filter((g) => g.status !== "REFUNDED")
    .map((g) => ({
      id: g.id,
      kind: "gift" as const,
      token: g.token as Address,
      tokenDecimals: typeof g.tokenDecimals === "number" ? g.tokenDecimals : undefined,
      rawAmount: toBigInt(g.rawAmount),
      costBasisUSD: toBigInt(g.costBasisUSD),
      status: g.status === "CLAIMED" ? ("CLAIMED" as const) : ("PENDING" as const),
      expiry: toBigInt(g.expiryTimestamp),
    }));
  const potIds = [...new Set(data.contributions.map((c) => c.potId))];
  const pots = potIds.length
    ? (await indexerQuery<PotsQueryResult>(POTS_QUERY, { ids: potIds })).pots
    : [];
  const potById = new Map(pots.map((p) => [p.id, p]));
  const stakes: Position[] = data.contributions
    .filter((c) => !c.refunded && potById.has(c.potId))
    .map((c) => {
      const pot = potById.get(c.potId)!;
      const decimals =
        typeof c.tokenDecimals === "number"
          ? c.tokenDecimals
          : typeof pot.tokenDecimals === "number"
            ? pot.tokenDecimals
            : undefined;
      return {
        id: c.id,
        potId: c.potId,
        kind: "pot" as const,
        token: pot.token as Address,
        tokenDecimals: decimals,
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

const PRIMARY_BUTTON =
  "inline-flex h-12 w-fit cursor-pointer items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-50";

const VIEWER_TABS: StudioTab[] = ["overview", "positions"];

const TAB_TITLES: Record<StudioTab, string> = {
  overview: "Overview",
  gifts: "Incoming gifts",
  overlay: "Overlay",
  positions: "Sent & refunds",
  profile: "Profile & link",
};

function Notice({ children }: { children: ReactNode }) {
  return <main className="px-6 pt-28 pb-16 font-semibold text-text-secondary">{children}</main>;
}

/** Setup notice with an escape hatch: a signed-in user with no studio header yet can still sign out. */
function SetupNotice({ session }: { session: Session }) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  async function signOut() {
    if (pending) return;
    setPending(true);
    try {
      await session.logout();
      router.replace("/");
    } catch (err) {
      console.error("sign out failed", err);
      setPending(false);
    }
  }
  return (
    <Notice>
      <p>Setting up your account…</p>
      <button
        type="button"
        disabled={pending}
        onClick={() => void signOut()}
        className="mt-4 inline-flex h-8 cursor-pointer items-center rounded-md border border-line bg-paper px-3 font-mono text-xs font-normal text-ink transition-colors hover:bg-paper-2 disabled:opacity-50"
      >
        Sign out
      </button>
    </Notice>
  );
}

/** Gates on the session, then hands a settled identity to the studio. */
function Dashboard() {
  const searchParams = useSearchParams();
  const session = useSession();

  if (session.mode === "dev") {
    return <Studio session={session} username={searchParams.get("username") ?? undefined} />;
  }
  if (!session.ready) return <Notice>loading</Notice>;
  if (!session.authenticated) {
    return (
      <main className="mx-auto max-w-md px-6 pt-28 pb-16">
        <section className="rounded-[36px] bg-card p-6 sm:p-8">
          <h1 className="display text-[28px] leading-tight text-ink">Creator studio</h1>
          <p className="mt-1.5 mb-6 text-[14.5px] font-medium text-text-secondary">
            Sign in with your email to open your dashboard.
          </p>
          <button type="button" className={PRIMARY_BUTTON} onClick={() => void session.login()}>
            Sign in with email
          </button>
        </section>
      </main>
    );
  }
  // The username lookup is still pending, or the embedded wallet is still
  // being created: neither is "no username yet".
  if (!session.user || !session.usernameReady) return <SetupNotice session={session} />;
  return <Studio key={session.user.username ?? ""} session={session} username={session.user.username} />;
}

/**
 * The studio for a settled identity: a creator (username, hash-keyed) or a
 * username-less viewer who only sees onboarding, wallet and sent gifts.
 * In dev mode the username comes from `?username=` and everything is read-only.
 */
function Studio({ session, username }: { session: Session; username?: string }) {
  const privy = session.mode === "privy";
  const creator = Boolean(username) || !privy;
  const hash = username ? handleHash(OKKOTS_PLATFORM, username) : undefined;
  const indexerConfigured = Boolean(process.env.NEXT_PUBLIC_INDEXER_HTTP);
  const [activeTab, setActiveTab] = useState<StudioTab>("overview");

  const [state, setState] = useState<DashboardDataState>("loading");
  const [portfolio, setPortfolio] = useState<Portfolio>();
  const [incomingGifts, setIncomingGifts] = useState<IncomingGiftRow[]>([]);
  const [incomingError, setIncomingError] = useState<string>();
  // privy: the embedded wallet; dev: whatever injected wallet the visitor connects
  const [injectedWallet, setInjectedWallet] = useState<Address>();
  const wallet = privy ? session.user?.wallet : injectedWallet;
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
    if (!wallet || !indexerConfigured) return;
    let cancelled = false;
    fetchPositions(wallet)
      .then(({ positions: rows, giftsSent: count }) => {
        if (cancelled) return;
        setPositions(rows);
        setGiftsSent(count);
      })
      .catch((e) => {
        if (!cancelled) setError(errorMessage(e));
      });
    return () => {
      cancelled = true;
    };
  }, [wallet, indexerConfigured]);

  async function connect() {
    setError(undefined);
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as Address[];
      setInjectedWallet(accounts[0]);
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
        params: [withBuilderCode({ from: wallet, to: getEscrowAddress(), data })],
      })) as `0x${string}`;
      setTxHash(hashResult);
    } catch (e) {
      setError(revertReason(e));
    }
  }

  const now = Math.floor(Date.now() / 1000);
  const pendingCount = incomingGifts.filter((g) => isClaimable(g, now)).length;
  const creatorHref = username ? `/${username}` : "/";

  // The privy account wallet cannot refund (the escrow wants msg.sender ==
  // sender and the embedded wallet holds no ETH); dev's injected wallet can.
  const positionsSection = (
    <PositionsSection
      wallet={wallet}
      positions={positions}
      now={now}
      onConnect={privy ? undefined : connect}
      onRefund={privy ? undefined : refund}
      canRefund={!privy}
    />
  );

  return (
    <StudioShell
      activeTab={activeTab}
      tabs={creator ? undefined : VIEWER_TABS}
      onTabChange={setActiveTab}
      handle={username}
      creatorHref={creatorHref}
      pendingCount={pendingCount}
      session={session}
      wallet={wallet}
    >
      <div className="space-y-8">
        <header className="space-y-1.5">
          <h1 className="display text-[clamp(2rem,4vw,2.75rem)] leading-[0.95] break-words text-ink">
            {TAB_TITLES[activeTab]}
          </h1>
          <p className="font-mono text-[12px] font-medium tracking-[0.08em] text-text-secondary uppercase">
            {username ? `@${username} · ${OKKOTS_PLATFORM}` : "Creator studio"}
          </p>
          <p className="w-fit max-w-full pt-1 text-[13px] font-semibold break-words">
            {privy ? (
              <span className="inline-block rounded-2xl bg-gain-50 px-3 py-2 text-gain">
                {username ? `signed in as @${username}` : "signed in — no username yet"}
              </span>
            ) : (
              <span className="inline-block rounded-2xl bg-yellow px-3 py-2 text-ink">
                dev session — identity from ?username=, unverified
              </span>
            )}
          </p>
        </header>

        {!hash && !privy && (
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">
            missing username query parameter, e.g. /dashboard?username=alice
          </p>
        )}

        {error && (
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">
            {error}
          </p>
        )}
        {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}

        {!creator && activeTab === "overview" && (
          <>
            <OnboardingCard session={session} 
              // the swap to the creator view comes from the key remount once the session has the username
              onRegistered={() => {}}
            />
            <WalletCard session={session} />
            {positionsSection}
          </>
        )}

        {creator && activeTab === "overview" && (
          <>
            <StatsGrid state={state} portfolio={portfolio} giftsSent={giftsSent} />

            <IncomingGiftsSection gifts={incomingGifts} part="attention" now={now} error={incomingError} />

            <div className="grid gap-4 lg:grid-cols-2">
              <QuickGiftLinkCard handle={username} />
              <IncomingGiftsSection
                gifts={incomingGifts}
                part="recent"
                mode="overview"
                onViewAll={() => setActiveTab("gifts")}
                now={now}
                error={incomingError}
              />
            </div>

            <OverlayWidgetCard handle={username} />

            {privy && <WalletCard session={session} />}

            {positionsSection}
          </>
        )}

        {creator && activeTab === "gifts" && (
          <IncomingGiftsSection gifts={incomingGifts} mode="full" now={now} error={incomingError} />
        )}

        {creator && activeTab === "overlay" && <OverlayWidgetCard handle={username} expanded />}

        {activeTab === "positions" && positionsSection}

        {creator && activeTab === "profile" && (
          <div className="space-y-6">
            {privy && username && (
              <>
                <ProfileCard session={session} username={username} />
                <WishlistCard session={session} />
              </>
            )}
            <QuickGiftLinkCard handle={username} />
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
