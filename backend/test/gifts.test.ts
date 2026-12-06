// Task 25 check: replay fake gift events through the handlers against an
// in-memory entity store and assert the portfolio aggregates move exactly
// as the escrow's own state machine does. The fake payload omits
// block/transaction (the handlers never read them) and is cast into the
// codegen event types. The token's registry row (Task 38) is seeded by
// replaying an ApprovedTokenSet with 18 decimals, matching these 18-dec
// fixtures. Uses node:test via `npm test`.

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ApprovedTokenEntity,
  EvmOnEventContext,
  GiftEntity,
  GifterReputation,
  StreamerPortfolio,
} from "envio";
import { onApprovedTokenSet, type ApprovedTokenSetEvent } from "../src/handlers/ApprovedTokens";
import {
  onGiftClaimed,
  onGiftCreated,
  onGiftRefunded,
  type GiftClaimedEvent,
  type GiftCreatedEvent,
  type GiftRefundedEvent,
} from "../src/handlers/Gifts";

// Raw chain values: amounts are raw B20 units, costBasisUSD is the raw
// 8-decimal basis. Handlers must store them unscaled.
const GIFT_ID = "0x0000000000000000000000000000000000000000000000000000000000000001";
const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const SENDER = "0x1000000000000000000000000000000000000001";
const RECIPIENT = "0x2000000000000000000000000000000000000002";
const TOKEN = "0x3000000000000000000000000000000000000003";
const AMOUNT = 1_000_000n;
const COST_BASIS = 12_340_000_000n; // raw 8-decimal basis
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const PAY_TOKEN = "0x5000000000000000000000000000000000000005";
const PAY_AMOUNT = 10_000_000n; // raw 6-decimal USDC
// Multi-line on purpose: no handler may assume message or handle fits a
// single line.
const BLOCK_TIMESTAMP = 1_700_000_123; // envio exposes block.timestamp as a number
const MESSAGE = "gg on the raid\nhere is something small\nfor the setup fund";

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const approvedTokens = new Map<string, ApprovedTokenEntity>();
  const gifts = new Map<string, GiftEntity>();
  const portfolios = new Map<string, StreamerPortfolio>();
  const reputations = new Map<string, GifterReputation>();

  const ops = <T extends { id: string }>(store: Map<string, T>) => ({
    get: async (id: string) => store.get(id),
    getOrThrow: async (id: string) => {
      const entity = store.get(id);
      assert.ok(entity !== undefined, `no entity with id ${id}`);
      return entity;
    },
    set: (entity: T) => {
      store.set(entity.id, entity);
    },
  });

  const context = {
    ApprovedTokenEntity: ops(approvedTokens),
    GiftEntity: ops(gifts),
    StreamerPortfolio: ops(portfolios),
    GifterReputation: ops(reputations),
    GifterStats: ops(new Map()),
  } as unknown as EvmOnEventContext;

  return { context, gifts, portfolios, reputations };
}

/** Registry row for TOKEN, seeded by replaying the escrow's own event. */
async function seedRegistry(context: EvmOnEventContext, decimals: bigint) {
  await onApprovedTokenSet({
    event: {
      eventName: "ApprovedTokenSet",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { token: TOKEN, enabled: true, feed: TOKEN, policyId: `0x${"0".repeat(64)}`, decimals },
    } as unknown as ApprovedTokenSetEvent,
    context,
  });
}

/** Fake GiftCreated; `payToken` marks the route (zero = stock-paid). */
function giftCreatedEvent(overrides: Partial<GiftCreatedEvent["params"]> = {}): GiftCreatedEvent {
  return {
    eventName: "GiftCreated",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: {
      giftId: GIFT_ID,
      sender: SENDER,
      handleHash: HANDLE_HASH,
      token: TOKEN,
      amount: AMOUNT,
      costBasisUSD: COST_BASIS,
      priceUpdatedAt: 1_700_000_000n,
      unlockTimestamp: 1_700_100_000n,
      expiryTimestamp: 1_700_400_000n,
      unlockType: 1n,
      platform: "twitch",
      handle: "kirakira",
      cardTheme: "gold",
      message: MESSAGE,
      payToken: ZERO_ADDRESS,
      payAmount: 0n,
      ...overrides,
    },
    block: { number: 100, timestamp: BLOCK_TIMESTAMP, hash: "0x00" },
  } as unknown as GiftCreatedEvent;
}

function giftClaimedEvent(): GiftClaimedEvent {
  return {
    eventName: "GiftClaimed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { giftId: GIFT_ID, recipient: RECIPIENT, nftTokenId: 7n },
  } as unknown as GiftClaimedEvent;
}

function giftRefundedEvent(): GiftRefundedEvent {
  return {
    eventName: "GiftRefunded",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { giftId: GIFT_ID, sender: SENDER },
  } as unknown as GiftRefundedEvent;
}

test("created then claimed: pending zero, claimed holds the raw amount", async () => {
  const f = fakeContext();
  await seedRegistry(f.context, 18n);
  await onGiftCreated({ event: giftCreatedEvent(), context: f.context });

  const pending = f.portfolios.get(HANDLE_HASH);
  assert.ok(pending, "portfolio row exists after creation");
  assert.equal(pending.pendingAmount, AMOUNT);
  assert.equal(pending.pendingCostBasis, COST_BASIS);
  assert.equal(pending.claimedAmount, 0n);
  assert.equal(pending.totalGifts, 1);

  const created = f.gifts.get(GIFT_ID);
  assert.ok(created, "gift row exists after creation");
  assert.equal(created.status, "PENDING");
  assert.equal(created.rawAmount, AMOUNT);
  assert.equal(created.unlockType, 1);
  assert.equal(created.message, MESSAGE, "multi-line message stored verbatim");
  assert.equal(created.handle, "kirakira");
  assert.equal(created.payToken, ZERO_ADDRESS, "stock-paid gift carries the zero pay token");
  assert.equal(created.payAmount, 0n, "stock-paid gift carries zero pay amount");

  await onGiftClaimed({ event: giftClaimedEvent(), context: f.context });

  const portfolio = f.portfolios.get(HANDLE_HASH);
  assert.ok(portfolio, "portfolio row exists after claim");
  assert.equal(portfolio.pendingAmount, 0n);
  assert.equal(portfolio.pendingCostBasis, 0n);
  assert.equal(portfolio.claimedAmount, AMOUNT);
  assert.equal(portfolio.claimedCostBasis, COST_BASIS);
  assert.equal(portfolio.totalGifts, 1);

  const gift = f.gifts.get(GIFT_ID);
  assert.ok(gift, "gift row exists after claim");
  assert.equal(gift.status, "CLAIMED");
  assert.equal(gift.recipient, RECIPIENT);
  assert.equal(gift.nftTokenId, 7n);

  const reputation = f.reputations.get(SENDER);
  assert.ok(reputation, "gifter reputation exists after claim");
  assert.equal(reputation.giftsCount, 1);
});

test("a swap-paid gift carries its pay token and spend verbatim", async () => {
  const f = fakeContext();
  await seedRegistry(f.context, 18n);
  await onGiftCreated({ event: giftCreatedEvent({ payToken: PAY_TOKEN, payAmount: PAY_AMOUNT }), context: f.context });

  const created = f.gifts.get(GIFT_ID);
  assert.ok(created, "gift row exists after creation");
  assert.equal(created.payToken, PAY_TOKEN, "pay token stored verbatim");
  assert.equal(created.payAmount, PAY_AMOUNT, "raw spend stored unscaled");

  const portfolio = f.portfolios.get(HANDLE_HASH);
  assert.ok(portfolio, "portfolio row exists after creation");
  assert.equal(portfolio.pendingAmount, AMOUNT, "portfolio still aggregates the stock amount");
  assert.equal(portfolio.pendingCostBasis, COST_BASIS, "portfolio still aggregates the raw basis");
});

test("created then refunded: pending and claimed zero, totalGifts kept", async () => {
  const f = fakeContext();
  await seedRegistry(f.context, 18n);
  await onGiftCreated({ event: giftCreatedEvent(), context: f.context });
  await onGiftRefunded({ event: giftRefundedEvent(), context: f.context });

  const portfolio = f.portfolios.get(HANDLE_HASH);
  assert.ok(portfolio, "portfolio row exists after refund");
  assert.equal(portfolio.pendingAmount, 0n);
  assert.equal(portfolio.pendingCostBasis, 0n);
  assert.equal(portfolio.claimedAmount, 0n);
  assert.equal(portfolio.claimedCostBasis, 0n);
  assert.equal(portfolio.totalGifts, 1);

  const gift = f.gifts.get(GIFT_ID);
  assert.ok(gift, "gift row exists after refund");
  assert.equal(gift.status, "REFUNDED");
  assert.equal(f.reputations.size, 0, "refund never bumps gifter reputation");
});

test("createdAt is the creation block timestamp and survives claim and refund", async () => {
  for (const settle of ["claim", "refund"] as const) {
    const f = fakeContext();
    await seedRegistry(f.context, 18n);
    await onGiftCreated({ event: giftCreatedEvent(), context: f.context });

    const created = f.gifts.get(GIFT_ID);
    assert.ok(created, "gift row exists after creation");
    assert.equal(created.createdAt, BigInt(BLOCK_TIMESTAMP), "createdAt is the block timestamp as bigint");
    assert.notEqual(created.createdAt, created.expiryTimestamp, "createdAt is not the expiry");

    if (settle === "claim") await onGiftClaimed({ event: giftClaimedEvent(), context: f.context });
    else await onGiftRefunded({ event: giftRefundedEvent(), context: f.context });

    const settled = f.gifts.get(GIFT_ID);
    assert.ok(settled, `gift row exists after ${settle}`);
    assert.equal(settled.status, settle === "claim" ? "CLAIMED" : "REFUNDED");
    assert.equal(settled.createdAt, BigInt(BLOCK_TIMESTAMP), `${settle} leaves createdAt unchanged`);
  }
});
