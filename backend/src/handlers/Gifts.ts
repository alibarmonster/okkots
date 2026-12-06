// StonkGiftEscrow gift handlers (Task 25): GiftCreated seeds the gift row
// and the streamer's portfolio aggregates, GiftClaimed moves the pending
// sums into claimed and counts the gifter, GiftRefunded drops the pending
// sums without touching claimed. Amounts stay in the chain's raw B20
// units and the raw 8-decimal USD basis: this module never scales by the
// token's share multiplier (sharesUI is derived at read time in the web
// layer). tokenDecimals comes from the ApprovedTokenSet registry row
// (Task 38), so consumers format raw amounts at the token's own scale,
// never a fixed 1e18. payToken and payAmount ride verbatim from the
// event (the zero address and zero for stock-paid gifts), so consumers
// can tell the two routes apart. createdAt is the emitting block's unix
// seconds (event.block.timestamp is a number, stored as BigInt), set once
// at creation and carried through claim and refund by the entity spread.
// String params are stored verbatim,
// never assumed single-line.

import type { EvmOnEventHandler, Global } from "envio";
import { applyGifterDelta } from "./GifterStats";

type EscrowEvents = Global["config"]["evm"]["contracts"]["StonkGiftEscrow"];

export type GiftCreatedEvent = EscrowEvents["GiftCreated"];
export type GiftClaimedEvent = EscrowEvents["GiftClaimed"];
export type GiftRefundedEvent = EscrowEvents["GiftRefunded"];

/** A fresh portfolio row for a handleHash seen for the first time. */
function emptyPortfolio(
  handleHash: GiftCreatedEvent["params"]["handleHash"],
  platform: string,
  handle: string,
) {
  return {
    id: handleHash,
    platform,
    handle,
    handleHash,
    totalGifts: 0,
    pendingAmount: 0n,
    pendingCostBasis: 0n,
    claimedAmount: 0n,
    claimedCostBasis: 0n,
  };
}

/** Upsert the gift row and fold the amount into the portfolio aggregates. */
export const onGiftCreated: EvmOnEventHandler<GiftCreatedEvent> = async ({ event, context }) => {
  const p = event.params;
  const approved = await context.ApprovedTokenEntity.getOrThrow(p.token);

  context.GiftEntity.set({
    id: p.giftId,
    status: "PENDING",
    sender: p.sender,
    recipient: undefined,
    token: p.token,
    tokenDecimals: approved.decimals,
    rawAmount: p.amount,
    sharesUI: undefined,
    costBasisUSD: p.costBasisUSD,
    priceUpdatedAt: p.priceUpdatedAt,
    unlockTimestamp: p.unlockTimestamp,
    expiryTimestamp: p.expiryTimestamp,
    createdAt: BigInt(event.block.timestamp),
    unlockType: Number(p.unlockType),
    platform: p.platform,
    handle: p.handle,
    handleHash: p.handleHash,
    cardTheme: p.cardTheme,
    message: p.message,
    nftTokenId: undefined,
    payToken: p.payToken,
    payAmount: p.payAmount,
  });

  const existing = await context.StreamerPortfolio.get(p.handleHash);
  const portfolio = existing ?? emptyPortfolio(p.handleHash, p.platform, p.handle);
  context.StreamerPortfolio.set({
    ...portfolio,
    totalGifts: portfolio.totalGifts + 1,
    pendingAmount: portfolio.pendingAmount + p.amount,
    pendingCostBasis: portfolio.pendingCostBasis + p.costBasisUSD,
  });

  await applyGifterDelta(context, {
    handleHash: p.handleHash,
    token: p.token,
    sender: p.sender,
    tokenDecimals: approved.decimals,
    giftCountDelta: 1,
    amountDelta: p.amount,
    basisDelta: p.costBasisUSD,
    activityAt: p.priceUpdatedAt,
  });
};

/** Mark the gift CLAIMED, move its sums from pending to claimed, count the gifter. */
export const onGiftClaimed: EvmOnEventHandler<GiftClaimedEvent> = async ({ event, context }) => {
  const { giftId, recipient, nftTokenId } = event.params;
  const gift = await context.GiftEntity.getOrThrow(giftId);

  context.GiftEntity.set({
    ...gift,
    status: "CLAIMED",
    recipient,
    nftTokenId,
  });

  const portfolio = await context.StreamerPortfolio.getOrThrow(gift.handleHash);
  context.StreamerPortfolio.set({
    ...portfolio,
    pendingAmount: portfolio.pendingAmount - gift.rawAmount,
    pendingCostBasis: portfolio.pendingCostBasis - gift.costBasisUSD,
    claimedAmount: portfolio.claimedAmount + gift.rawAmount,
    claimedCostBasis: portfolio.claimedCostBasis + gift.costBasisUSD,
  });

  const reputation =
    (await context.GifterReputation.get(gift.sender)) ?? {
      id: gift.sender,
      sender: gift.sender,
      giftsCount: 0,
    };
  context.GifterReputation.set({ ...reputation, giftsCount: reputation.giftsCount + 1 });
};

/** Mark the gift REFUNDED and subtract its sums from pending only. */
export const onGiftRefunded: EvmOnEventHandler<GiftRefundedEvent> = async ({ event, context }) => {
  const { giftId } = event.params;
  const gift = await context.GiftEntity.getOrThrow(giftId);

  context.GiftEntity.set({ ...gift, status: "REFUNDED" });

  const portfolio = await context.StreamerPortfolio.getOrThrow(gift.handleHash);
  context.StreamerPortfolio.set({
    ...portfolio,
    pendingAmount: portfolio.pendingAmount - gift.rawAmount,
    pendingCostBasis: portfolio.pendingCostBasis - gift.costBasisUSD,
  });

  await applyGifterDelta(context, {
    handleHash: gift.handleHash,
    token: gift.token,
    sender: gift.sender,
    tokenDecimals: gift.tokenDecimals,
    giftCountDelta: -1,
    amountDelta: -gift.rawAmount,
    basisDelta: -gift.costBasisUSD,
    activityAt: gift.priceUpdatedAt,
  });
};
