// F3 leaderboard aggregates: one GifterStats row per (handleHash, token,
// sender), credited on GiftCreated and PotContributed and debited by the
// matching refunds. Gift and pot handlers both call applyGifterDelta so
// the accounting rules live in exactly one place. Amounts stay raw B20
// units and the raw 8-decimal USD basis; giftCount moves only for gifts,
// never for pot contributions. lastActivityAt rides the event's
// priceUpdatedAt, the only timestamp the handlers read.

import type { EvmOnEventContext } from "envio";

export interface GifterDelta {
  handleHash: `0x${string}`;
  token: string;
  sender: string;
  tokenDecimals: number;
  giftCountDelta: number;
  amountDelta: bigint;
  basisDelta: bigint;
  activityAt: bigint;
}

/** Apply a signed delta to the triple's stats row, creating it if new. */
export async function applyGifterDelta(context: EvmOnEventContext, delta: GifterDelta): Promise<void> {
  const id = `${delta.handleHash}-${delta.token}-${delta.sender}`;
  const existing = await context.GifterStats.get(id);
  const base = existing ?? {
    id,
    handleHash: delta.handleHash,
    token: delta.token,
    sender: delta.sender,
    tokenDecimals: delta.tokenDecimals,
    giftCount: 0,
    rawTotal: 0n,
    costBasisUSDTotal: 0n,
    lastActivityAt: 0n,
  };

  context.GifterStats.set({
    ...base,
    giftCount: base.giftCount + delta.giftCountDelta,
    rawTotal: base.rawTotal + delta.amountDelta,
    costBasisUSDTotal: base.costBasisUSDTotal + delta.basisDelta,
    lastActivityAt: delta.activityAt,
  });
}
