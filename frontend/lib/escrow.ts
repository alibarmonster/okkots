// Typed read client for StonkGiftEscrow. Gifts and feed prices come straight
// from the chain through viem; the per-handle portfolio comes from the
// indexer's GraphQL endpoint because the escrow exposes no per-handle view;
// gift transactions share the Builder Code suffix helper. Stock-paid gifts
// encode `depositGift`; USDC-paid gifts encode `createGiftWithSwap` with
// both structs in the escrow's exact field order.
import { encodeFunctionData, parseAbi } from "viem";

import { type Address, type Client, getEscrowAddress, getPublicClient } from "./chain";
import { indexerQuery, toBigInt } from "./indexer";
import type { ClaimAuth, MilestoneClaimAuth, WishlistAuth } from "./voucher";

const escrowAbi = parseAbi([
  "function gifts(bytes32 giftId) view returns ((address sender, address token, uint256 amount, uint256 costBasisUSD, uint64 priceUpdatedAt, uint64 unlockTimestamp, uint64 expiryTimestamp, uint8 unlockType, uint8 status, bytes32 milestoneHash, bytes32 handleHash, string platform, string handle, string cardTheme, string message))",
  "function approvedToken(address token) view returns ((bool enabled, uint64 feedDecimals, address feed, bytes32 policyId, uint8 decimals))",
  "function wishlistOf(bytes32 handleHash) view returns (address)",
  "function depositNonce(address sender) view returns (uint256)",
]);

const feedAbi = parseAbi([
  "function latestRoundData() view returns (uint80 roundId, int256 answer, uint256 startedAt, uint256 updatedAt, uint80 answeredInRound)",
]);

/// Gift lifecycle mirroring the escrow's `GiftStatus`.
export enum GiftStatus {
  PENDING = 0,
  CLAIMED = 1,
  REFUNDED = 2,
}

/// How a gift unlocks, mirroring the escrow's `UnlockType`.
export enum UnlockType {
  TIME = 0,
  MILESTONE = 1,
}

/** One stored gift, raw token units and 8-decimal cost basis. */
export interface Gift {
  sender: Address;
  token: Address;
  amount: bigint;
  costBasisUSD: bigint;
  priceUpdatedAt: bigint;
  unlockTimestamp: bigint;
  expiryTimestamp: bigint;
  unlockType: UnlockType;
  status: GiftStatus;
  milestoneHash: `0x${string}`;
  handleHash: `0x${string}`;
  platform: string;
  handle: string;
  cardTheme: string;
  message: string;
}

/** Per-handle aggregates from the indexer, raw token units. */
export interface Portfolio {
  platform: string;
  handle: string;
  totalGifts: number;
  pendingAmount: bigint;
  pendingCostBasis: bigint;
  claimedAmount: bigint;
  claimedCostBasis: bigint;
}

/** Latest feed answer for one approved token. */
export interface FeedPrice {
  /** USD per token, scaled from the 8-decimal feed answer. */
  price: number;
  /** Round timestamp, seconds since epoch. */
  updatedAt: number;
  /** Token's own decimals from the escrow registry; raw amounts scale by 10^decimals, never a fixed 1e18. */
  decimals: number;
}

const ZERO_ADDRESS: Address = "0x0000000000000000000000000000000000000000";

const depositAbi = parseAbi([
  "function depositGift((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256)) returns (bytes32 giftId)",
]);

const claimAbi = parseAbi([
  "function claimGift((bytes32,bytes32,address,uint256),bytes)",
  "function claimMilestoneGift((bytes32,bytes32,address,bytes32,uint256),bytes)",
]);

const potClaimAbi = parseAbi([
  "function claimPot(bytes32 potId, (bytes32,bytes32,address,bytes32,uint256) auth, bytes signature)",
]);

const wishlistAbi = parseAbi([
  "function setStockWishlist((bytes32,address,uint256) auth, bytes signature)",
]);

const potMilestoneAbi = parseAbi([
  "function potMilestone(bytes32 potId) view returns ((uint8 stage, address proposer, address recipient, address disputer, uint64 proposedAt, uint256 bond, string proofURI))",
]);

const refundAbi = parseAbi([
  "function refundExpiredGift(bytes32 giftId)",
  "function refundContribution(bytes32 potId, address contributor)",
]);

const potLifecycleAbi = parseAbi([
  "function finalizePotMilestone(bytes32 potId)",
  "function claimResolvedPot(bytes32 potId)",
]);

const createWithSwapAbi = parseAbi([
  "function createGiftWithSwap((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256)) returns (bytes32 giftId)",
]);

const createWithSwapPermitAbi = parseAbi([
  "function createGiftWithSwapPermit((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256),address,uint256,uint256,bytes,bytes) returns (bytes32 giftId)",
]);

/**
 * Everything `depositGift` needs, mirroring the escrow's `DepositParams`.
 */
export interface DepositParams {
  token: Address;
  amount: bigint;
  platform: string;
  handle: string;
  cardTheme: string;
  message: string;
  unlockTimestamp: bigint;
  expiryTimestamp: bigint;
  unlockType: number;
  milestoneHash: `0x${string}`;
  /** Zero skips the on-chain slippage guard. */
  maxCostBasisUSD: bigint;
}

/** The swap leg of `createGiftWithSwap`, mirroring the escrow's `SwapParams`. */
export interface SwapParams {
  /** Enabled pay token pulled from the sender. */
  tokenIn: Address;
  /** Raw pay-token units to pull and swap. */
  amountIn: bigint;
  /** Stock floor the swap must deliver; zero reverts on chain. */
  minStockOut: bigint;
  /** Uniswap v3 pool fee tier for tokenIn → stock. */
  fee: number;
  /** Latest acceptable swap time; the escrow requires `now <= deadline`. */
  deadline: bigint;
}

/**
 * Encodes a `depositGift` call with its single struct argument.
 * @param p Deposit parameters; strings are capped per field by the form.
 * @returns Call data for `eth_sendTransaction`, before the Builder Code
 *          suffix is appended by {@link withBuilderCode}.
 */
export function encodeDepositGift(p: DepositParams): `0x${string}` {
  return encodeFunctionData({
    abi: depositAbi,
    functionName: "depositGift",
    args: [[
      p.token,
      p.amount,
      p.platform,
      p.handle,
      p.cardTheme,
      p.message,
      p.unlockTimestamp,
      p.expiryTimestamp,
      p.unlockType,
      p.milestoneHash,
      p.maxCostBasisUSD,
    ]],
  });
}

/**
 * Encodes a `createGiftWithSwap` call: the gift struct followed by the
 * swap struct, field order mirroring the escrow exactly — read off
 * `StonkGiftEscrow.sol`, never guessed. On this route the escrow ignores
 * `p.amount` and `p.maxCostBasisUSD`; pass zeros.
 * @param p Gift parameters, as `depositGift` takes them.
 * @param s Swap leg; `tokenIn` must be an enabled pay token.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeCreateGiftWithSwap(p: DepositParams, s: SwapParams): `0x${string}` {
  return encodeFunctionData({
    abi: createWithSwapAbi,
    functionName: "createGiftWithSwap",
    args: [
      [
        p.token,
        p.amount,
        p.platform,
        p.handle,
        p.cardTheme,
        p.message,
        p.unlockTimestamp,
        p.expiryTimestamp,
        p.unlockType,
        p.milestoneHash,
        p.maxCostBasisUSD,
      ],
      [s.tokenIn, s.amountIn, s.minStockOut, s.fee, s.deadline],
    ],
  });
}

/**
 * Encodes a `createGiftWithSwapPermit` call for the gasless USDC permit
 * route (F10): the relayer submits this calldata and the escrow pulls
 * `donor`'s USDC via EIP-2612 permit after checking `giftSig`.
 */
export function encodeCreateGiftWithSwapPermit(
  p: DepositParams,
  s: SwapParams,
  donor: Address,
  giftDeadline: bigint,
  permitDeadline: bigint,
  permitSig: `0x${string}`,
  giftSig: `0x${string}`,
): `0x${string}` {
  return encodeFunctionData({
    abi: createWithSwapPermitAbi,
    functionName: "createGiftWithSwapPermit",
    args: [
      [
        p.token,
        p.amount,
        p.platform,
        p.handle,
        p.cardTheme,
        p.message,
        p.unlockTimestamp,
        p.expiryTimestamp,
        p.unlockType,
        p.milestoneHash,
        p.maxCostBasisUSD,
      ],
      [s.tokenIn, s.amountIn, s.minStockOut, s.fee, s.deadline],
      donor,
      giftDeadline,
      permitDeadline,
      permitSig,
      giftSig,
    ],
  });
}

/**
 * Encodes a `claimGift` call carrying the signed TIME authorization.
 * @param auth Claim authorization signed by the trusted signer.
 * @param signature EIP-712 signature over the auth digest.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeClaimGift(auth: ClaimAuth, signature: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: claimAbi,
    functionName: "claimGift",
    args: [[auth.giftId, auth.handleHash, auth.recipient, auth.deadline], signature],
  });
}

/**
 * Encodes a `claimMilestoneGift` call carrying the signed MILESTONE
 * authorization with its milestone proof hash.
 * @param auth Milestone authorization whose hash matches the gift.
 * @param signature EIP-712 signature over the auth digest.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeClaimMilestoneGift(auth: MilestoneClaimAuth, signature: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: claimAbi,
    functionName: "claimMilestoneGift",
    args: [[auth.giftId, auth.handleHash, auth.recipient, auth.milestoneHash, auth.deadline], signature],
  });
}

/**
 * Encodes a `claimPot` call carrying the signed MILESTONE authorization
 * (the pot id doubles as the auth's giftId).
 * @param potId Pot being claimed.
 * @param auth Milestone authorization signed by the trusted signer.
 * @param signature EIP-712 signature over the auth digest.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeClaimPot(potId: `0x${string}`, auth: MilestoneClaimAuth, signature: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: potClaimAbi,
    functionName: "claimPot",
    args: [potId, [auth.giftId, auth.handleHash, auth.recipient, auth.milestoneHash, auth.deadline], signature],
  });
}

/**
 * Encodes a `setStockWishlist` call carrying the signer's wishlist voucher.
 * @param auth Wishlist authorization (zero token clears the choice).
 * @param signature EIP-712 signature over the auth digest.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeSetStockWishlist(auth: WishlistAuth, signature: `0x${string}`): `0x${string}` {
  return encodeFunctionData({
    abi: wishlistAbi,
    functionName: "setStockWishlist",
    args: [[auth.handleHash, auth.token, auth.deadline], signature],
  });
}

/**
 * Encodes a `refundExpiredGift` call returning a PENDING, expired gift's
 * raw units to their sender.
 * @param giftId Id of the gift whose claim window closed.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeRefundExpiredGift(giftId: `0x${string}`): `0x${string}` {
  return encodeFunctionData({ abi: refundAbi, functionName: "refundExpiredGift", args: [giftId] });
}

/**
 * Encodes a `refundContribution` call pulling the caller's stake out of a
 * PENDING pot, before or after expiry.
 * @param potId Pot the contribution sits in.
 * @param contributor Contributor address; must be the transaction sender.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeRefundContribution(potId: `0x${string}`, contributor: Address): `0x${string}` {
  return encodeFunctionData({ abi: refundAbi, functionName: "refundContribution", args: [potId, contributor] });
}

/**
 * Encodes the permissionless `finalizePotMilestone` call: closes an
 * undisputed proposal once its challenge window has elapsed (F1).
 * @param potId Pot whose PROPOSED milestone went unchallenged.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeFinalizePotMilestone(potId: `0x${string}`): `0x${string}` {
  return encodeFunctionData({ abi: potLifecycleAbi, functionName: "finalizePotMilestone", args: [potId] });
}

/**
 * Encodes the unsigned `claimResolvedPot` call: the undisputed challenge
 * window itself is the authorization, so no voucher is needed (F1).
 * Payout lands on the recipient frozen at proposal time.
 * @param potId Pot whose milestone finalized as RESOLVED.
 * @returns Call data for `eth_sendTransaction`.
 */
export function encodeClaimResolvedPot(potId: `0x${string}`): `0x${string}` {
  return encodeFunctionData({ abi: potLifecycleAbi, functionName: "claimResolvedPot", args: [potId] });
}

const MILESTONE_STAGES = ["NONE", "PROPOSED", "DISPUTED", "RESOLVED", "REJECTED"] as const;

/**
 * Reads a pot's milestone stage straight from the escrow, so a claim gate
 * never trusts a lagging indexer.
 * @param potId Pot id emitted by `PotCreated`.
 * @param client Optional viem client override.
 * @returns The on-chain stage; NONE when nobody proposed.
 */
export async function readPotStage(
  potId: `0x${string}`,
  client: Client = getPublicClient(),
): Promise<PotMilestoneRow["stage"]> {
  const m = (await client.readContract({
    address: getEscrowAddress(),
    abi: potMilestoneAbi,
    functionName: "potMilestone",
    args: [potId],
  })) as unknown as { stage: number };
  const stage = MILESTONE_STAGES[Number(m.stage)];
  if (!stage) throw new Error(`unknown milestone stage ${m.stage}`);
  return stage;
}

/**
 * Reads one stored gift.
 * @param giftId Gift id emitted by `GiftCreated`.
 * @param client Optional viem client override.
 * @returns The gift; all-zero fields when the id is unknown, per the
 *          contract's view.
 */
export async function readGift(giftId: `0x${string}`, client: Client = getPublicClient()): Promise<Gift> {
  return (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowAbi,
    functionName: "gifts",
    args: [giftId],
  })) as unknown as Gift;
}

/**
 * Reads the stock one streamer asked for, if any (F9).
 * @param handleHashOf Keccak hash of the (platform, handle) pair, as in
 *        `lib/voucher`'s `handleHash`.
 * @param client Optional viem client override.
 * @returns The wishlist token, or null when the streamer never asked or
 *          cleared their wishlist.
 * @throws Error when the escrow is unconfigured, so the gift page can
 *         render without the badge instead of failing.
 */
export async function readWishlist(
  handleHashOf: `0x${string}`,
  client: Client = getPublicClient(),
): Promise<Address | null> {
  const token = (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowAbi,
    functionName: "wishlistOf",
    args: [handleHashOf],
  })) as Address;
  return token === ZERO_ADDRESS ? null : token;
}

/**
 * Reads the donor's current escrow deposit nonce for `SwapGiftAuth` (F10).
 * @param sender Donor address.
 * @param client Optional viem client override.
 */
export async function readDepositNonce(sender: Address, client: Client = getPublicClient()): Promise<bigint> {
  return (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowAbi,
    functionName: "depositNonce",
    args: [sender],
  })) as bigint;
}

/**
 * Reads the latest price for an approved token from its chainlink-style
 * feed, plus the token's own decimals from the escrow registry.
 * @param token Approved B20 token address.
 * @param client Optional viem client override.
 * @throws Error when the token is not registered on the escrow or its feed
 *         answers non-positive.
 */
export async function readFeedPrice(token: Address, client: Client = getPublicClient()): Promise<FeedPrice> {
  const approved = (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowAbi,
    functionName: "approvedToken",
    args: [token],
  })) as unknown as { enabled: boolean; feed: Address; decimals: bigint };
  if (!approved.enabled || approved.feed === ZERO_ADDRESS) {
    throw new Error(`token ${token} is not approved on the escrow`);
  }
  const round = (await client.readContract({
    address: approved.feed,
    abi: feedAbi,
    functionName: "latestRoundData",
  })) as unknown as [bigint, bigint, bigint, bigint, bigint];
  const [, answer, , updatedAt] = round;
  if (answer <= 0n) throw new Error(`feed for ${token} returned a non-positive answer`);
  return { price: Number(answer) / 1e8, updatedAt: Number(updatedAt), decimals: Number(approved.decimals) };
}

/**
 * Reads one approved token's own decimals from the escrow registry, so
 * swap quotes and share displays scale by the token's real precision.
 * @param token Approved B20 token address.
 * @param client Optional viem client override.
 * @throws Error when the token is not registered on the escrow.
 */
export async function readTokenDecimals(token: Address, client: Client = getPublicClient()): Promise<number> {
  const approved = (await client.readContract({
    address: getEscrowAddress(),
    abi: escrowAbi,
    functionName: "approvedToken",
    args: [token],
  })) as unknown as { enabled: boolean; decimals: bigint };
  if (!approved.enabled) {
    throw new Error(`token ${token} is not approved on the escrow`);
  }
  return Number(approved.decimals);
}

interface RawPortfolio {
  platform: string;
  handle: string;
  totalGifts: number;
  pendingAmount: string | number;
  pendingCostBasis: string | number;
  claimedAmount: string | number;
  claimedCostBasis: string | number;
}

const PORTFOLIO_QUERY = `
  query Portfolio($id: String!) {
    StreamerPortfolio(where: { id: { _eq: $id } }, limit: 1) {
      platform
      handle
      totalGifts
      pendingAmount
      pendingCostBasis
      claimedAmount
      claimedCostBasis
    }
  }
`;

/**
 * Reads one handle's portfolio aggregates from the indexer's GraphQL endpoint.
 * @param handleHash Handle identity from `HandleLib.hash(platform, handle)`.
 * @throws Error when NEXT_PUBLIC_INDEXER_HTTP is unset, the request fails,
 *         or no portfolio is indexed — so the calling surface renders the
 *         "indexer missing" notice instead of showing zeros.
 */
export async function readPortfolio(handleHash: `0x${string}`): Promise<Portfolio> {
  const data = await indexerQuery<{ StreamerPortfolio?: RawPortfolio[] }>(PORTFOLIO_QUERY, {
    id: handleHash,
  });
  const row = data.StreamerPortfolio?.[0];
  if (!row) throw new Error(`no portfolio indexed for handle hash ${handleHash}`);
  return {
    platform: row.platform,
    handle: row.handle,
    totalGifts: row.totalGifts,
    pendingAmount: toBigInt(row.pendingAmount),
    pendingCostBasis: toBigInt(row.pendingCostBasis),
    claimedAmount: toBigInt(row.claimedAmount),
    claimedCostBasis: toBigInt(row.claimedCostBasis),
  };
}

/** One GifterStats leaderboard row, totals as raw 8-decimal USD strings. */
export interface TopGifterEntry {
  id: string;
  sender: string;
  giftCount: number;
  costBasisUSDTotal: bigint;
}

const GIFTER_STATS_QUERY = `
  query GifterStats($hash: String!, $first: Int!) {
    GifterStats(where: { handleHash: { _eq: $hash } }, order_by: { costBasisUSDTotal: desc }, limit: $first) {
      id
      sender
      giftCount
      costBasisUSDTotal
    }
  }
`;

/**
 * Reads a handle's top gifters from the indexer's GifterStats rows (F3).
 * Hasura ranks and limits by total deposit cost basis, descending; rows are
 * re-sorted here so the order never depends on the server.
 * @param handleHash Handle identity from `HandleLib.hash(platform, handle)`.
 * @param first Leaderboard size; defaults to five.
 * @throws Error when NEXT_PUBLIC_INDEXER_HTTP is unset or the query fails,
 *         so the calling surface renders its "indexer missing" notice.
 */
export async function readTopGifters(handleHash: `0x${string}`, first = 5): Promise<TopGifterEntry[]> {
  const data = await indexerQuery<{
    GifterStats?: { id: string; sender: string; giftCount: number; costBasisUSDTotal: string | number }[];
  }>(GIFTER_STATS_QUERY, { hash: handleHash, first });
  return (data.GifterStats ?? [])
    .map((row) => ({
      id: row.id,
      sender: row.sender,
      giftCount: row.giftCount,
      costBasisUSDTotal: toBigInt(row.costBasisUSDTotal),
    }))
    .sort((a, b) => (a.costBasisUSDTotal < b.costBasisUSDTotal ? 1 : a.costBasisUSDTotal > b.costBasisUSDTotal ? -1 : 0))
    .slice(0, first);
}

/** Thrown by `readPot` when the indexer answers but holds no row for the pot. */
export class PotNotIndexedError extends Error {}

/** One indexed pot, raw units and 8-decimal cost basis (F1 claim page). */
export interface PotRow {
  status: "PENDING" | "CLAIMED";
  token: Address;
  tokenDecimals: number;
  handleHash: `0x${string}`;
  milestoneHash: `0x${string}`;
  expiry: bigint;
  total: bigint;
  costBasisUSD: bigint;
}

/** Optimistic milestone state of one pot, mirroring the escrow (F1). */
export interface PotMilestoneRow {
  stage: "NONE" | "PROPOSED" | "DISPUTED" | "RESOLVED" | "REJECTED";
  proposer: Address;
  recipient: Address;
  disputer: Address | null;
  challengeDeadline: bigint;
  bond: bigint;
  proofURI: string;
}

const POT_QUERY = `
  query Pot($id: String!) {
    PotEntity(where: { id: { _eq: $id } }, limit: 1) {
      status
      token
      tokenDecimals
      handleHash
      milestoneHash
      expiry
      total
      costBasisUSD
    }
    PotMilestoneEntity(where: { id: { _eq: $id } }, limit: 1) {
      stage
      proposer
      recipient
      disputer
      challengeDeadline
      bond
      proofURI
    }
  }
`;

/**
 * Reads one pot and its optimistic milestone state from the indexer (F1).
 * The escrow exposes no pot view, so the indexer is the read surface; the
 * claim and finalize calls remain on-chain and revert on anything the
 * index has behind.
 * @param potId Pot id emitted by `PotCreated`.
 * @throws Error when NEXT_PUBLIC_INDEXER_HTTP is unset, the request
 *         fails, or no pot is indexed — so the claim page renders its
 *         notice instead of an empty card.
 */
export async function readPot(potId: `0x${string}`): Promise<{ pot: PotRow; milestone: PotMilestoneRow | null }> {
  const data = await indexerQuery<{
    PotEntity?: {
      status: "PENDING" | "CLAIMED";
      token: string;
      tokenDecimals: number;
      handleHash: string;
      milestoneHash: string;
      expiry: string | number;
      total: string | number;
      costBasisUSD: string | number;
    }[];
    PotMilestoneEntity?: {
      stage: PotMilestoneRow["stage"];
      proposer: string;
      recipient: string;
      disputer: string | null;
      challengeDeadline: string | number;
      bond: string | number;
      proofURI: string;
    }[];
  }>(POT_QUERY, { id: potId });
  const row = data.PotEntity?.[0];
  if (!row) throw new PotNotIndexedError(`no pot indexed for id ${potId}`);

  const m = data.PotMilestoneEntity?.[0];
  return {
    pot: {
      status: row.status,
      token: row.token as Address,
      tokenDecimals: row.tokenDecimals,
      handleHash: row.handleHash as `0x${string}`,
      milestoneHash: row.milestoneHash as `0x${string}`,
      expiry: toBigInt(row.expiry),
      total: toBigInt(row.total),
      costBasisUSD: toBigInt(row.costBasisUSD),
    },
    milestone: m
      ? {
          stage: m.stage,
          proposer: m.proposer as Address,
          recipient: m.recipient as Address,
          disputer: (m.disputer as Address | null) ?? null,
          challengeDeadline: toBigInt(m.challengeDeadline),
          bond: toBigInt(m.bond),
          proofURI: m.proofURI,
        }
      : null,
  };
}

/**
 * okkots's Base Builder Code (`bc_oj9xu8fw`) as an ERC-8021 data suffix.
 * Contracts ignore trailing call data; Base indexers read it to credit the
 * transaction to okkots.
 */
export const OKKOTS_BUILDER_SUFFIX = "0x62635f6f6a3978753866770b0080218021802180218021802180218021";

/**
 * Appends the Builder Code suffix to a transaction's call data.
 * NEXT_PUBLIC_BUILDER_CODE overrides the suffix; unset or empty uses
 * {@link OKKOTS_BUILDER_SUFFIX}, so every deploy is attributed without extra setup.
 * @param tx Transaction request carrying optional call data.
 * @returns The same transaction with the suffix appended to `data`.
 */
export function withBuilderCode<T extends { data?: `0x${string}` }>(tx: T): T {
  const suffix = process.env.NEXT_PUBLIC_BUILDER_CODE || OKKOTS_BUILDER_SUFFIX;
  const hex = suffix.startsWith("0x") ? suffix.slice(2) : suffix;
  return { ...tx, data: `${tx.data ?? "0x"}${hex}` };
}
