// F3 check: replay gift and pot events through the handlers and assert the
// GifterStats leaderboard rows sum exactly per (handleHash, token, sender):
// gifts credit giftCount and both totals, refunds debit exactly what was
// added, pot contributions move the totals without touching giftCount, and
// different senders never share a row. Values are raw units and raw basis,
// chosen so every assertion is bigint equality.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvmOnEventContext, GifterStats } from "envio";
import { onApprovedTokenSet, type ApprovedTokenSetEvent } from "../src/handlers/ApprovedTokens";
import { onGiftCreated, onGiftRefunded, type GiftCreatedEvent, type GiftRefundedEvent } from "../src/handlers/Gifts";
import {
  onPotContributed,
  onPotContributionRefunded,
  onPotCreated,
  type PotContributedEvent,
  type PotContributionRefundedEvent,
  type PotCreatedEvent,
} from "../src/handlers/Pots";

const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const MILESTONE_HASH = "0x0000000000000000000000000000000000000000000000000000000000000ff5";
const TOKEN = "0x3000000000000000000000000000000000000003";
const POT_ID = "0x0000000000000000000000000000000000000000000000000000000000000b17";
const GIFT_1 = "0x0000000000000000000000000000000000000000000000000000000000000a01";
const GIFT_2 = "0x0000000000000000000000000000000000000000000000000000000000000a02";
const ALICE = "0xa10000000000000000000000000000000000000c";
const BOB = "0xb20000000000000000000000000000000000000d";
const STATS_ID = `${HANDLE_HASH}-${TOKEN}-${ALICE}`;

function fakeContext() {
  const stats = new Map<string, GifterStats>();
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
    ApprovedTokenEntity: ops(new Map()),
    GiftEntity: ops(new Map()),
    StreamerPortfolio: ops(new Map()),
    PotEntity: ops(new Map()),
    ContributionEntity: ops(new Map()),
    GifterStats: ops(stats),
  } as unknown as EvmOnEventContext;

  return { context, stats };
}

async function seedRegistry(context: EvmOnEventContext) {
  await onApprovedTokenSet({
    event: {
      eventName: "ApprovedTokenSet",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { token: TOKEN, enabled: true, feed: TOKEN, policyId: `0x${"0".repeat(64)}`, decimals: 18n },
    } as unknown as ApprovedTokenSetEvent,
    context,
  });
}

function giftCreated(giftId: string, sender: string, amount: bigint, basis: bigint): GiftCreatedEvent {
  return {
    eventName: "GiftCreated",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: {
      giftId,
      sender,
      handleHash: HANDLE_HASH,
      token: TOKEN,
      amount,
      costBasisUSD: basis,
      priceUpdatedAt: 1_700_000_000n,
      unlockTimestamp: 1_700_000_000n,
      expiryTimestamp: 1_700_400_000n,
      unlockType: 0,
      platform: "x",
      handle: "whale",
      cardTheme: "neon",
      message: "gm",
      payToken: TOKEN,
      payAmount: 0n,
    },
    block: { number: 100, timestamp: 1_700_000_050, hash: "0x00" },
  } as unknown as GiftCreatedEvent;
}

test("gifts and pot contributions sum per sender; refunds debit exactly", async () => {
  const { context, stats } = fakeContext();
  await seedRegistry(context);

  // two gifts from alice, one from bob
  await onGiftCreated({ event: giftCreated(GIFT_1, ALICE, 1_000_000n, 10_000_000_000n), context });
  await onGiftCreated({ event: giftCreated(GIFT_2, ALICE, 500_000n, 5_000_000_000n), context });
  await onGiftCreated({
    event: giftCreated("0x0000000000000000000000000000000000000000000000000000000000000b01", BOB, 2_000_000n, 8_000_000_000n),
    context,
  });

  let row = stats.get(STATS_ID);
  assert.equal(row?.giftCount, 2);
  assert.equal(row?.rawTotal, 1_500_000n);
  assert.equal(row?.costBasisUSDTotal, 15_000_000_000n);
  assert.equal(row?.lastActivityAt, 1_700_000_000n);
  assert.equal(row?.tokenDecimals, 18);
  // bob aggregates independently
  assert.equal(stats.get(`${HANDLE_HASH}-${TOKEN}-${BOB}`)?.giftCount, 1);

  // refunding alice's first gift debits exactly its own weight
  await onGiftRefunded({
    event: {
      eventName: "GiftRefunded",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { giftId: GIFT_1 },
    } as unknown as GiftRefundedEvent,
    context,
  });
  row = stats.get(STATS_ID);
  assert.equal(row?.giftCount, 1);
  assert.equal(row?.rawTotal, 500_000n);
  assert.equal(row?.costBasisUSDTotal, 5_000_000_000n);

  // a pot contribution moves the totals but never giftCount
  await onPotCreated({
    event: {
      eventName: "PotCreated",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: {
        potId: POT_ID,
        token: TOKEN,
        handleHash: HANDLE_HASH,
        milestoneHash: MILESTONE_HASH,
        expiry: 1_700_400_000n,
        costBasisUSD: 0n,
      },
    } as unknown as PotCreatedEvent,
    context,
  });
  await onPotContributed({
    event: {
      eventName: "PotContributed",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: {
        potId: POT_ID,
        sender: ALICE,
        amount: 4_000_000n,
        costBasisUSD: 12_000_000_000n,
        priceUpdatedAt: 1_700_000_100n,
        newTotal: 4_000_000n,
      },
    } as unknown as PotContributedEvent,
    context,
  });
  row = stats.get(STATS_ID);
  assert.equal(row?.giftCount, 1);
  assert.equal(row?.rawTotal, 4_500_000n);
  assert.equal(row?.costBasisUSDTotal, 17_000_000_000n);
  assert.equal(row?.lastActivityAt, 1_700_000_100n);

  // and its refund takes the same weight back off
  await onPotContributionRefunded({
    event: {
      eventName: "PotContributionRefunded",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { potId: POT_ID, contributor: ALICE, amount: 4_000_000n },
    } as unknown as PotContributionRefundedEvent,
    context,
  });
  row = stats.get(STATS_ID);
  assert.equal(row?.giftCount, 1);
  assert.equal(row?.rawTotal, 500_000n);
  assert.equal(row?.costBasisUSDTotal, 5_000_000_000n);
});
