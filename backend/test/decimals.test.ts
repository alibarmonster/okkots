// Task 38 check: the token's own decimals, as the escrow re-emits them in
// ApprovedTokenSet, must ride every gift, pot and contribution row so no
// consumer ever scales raw amounts by a hard-coded 1e18. The registry
// event is the indexer's only decimals source — deposit and pot events
// carry raw units without repeating it, and the escrow itself read
// IB20(token).decimals() before emitting. The fake payload omits
// block/transaction (the handlers never read them) and is cast into the
// codegen event types. Uses node:test via `npm test`.

import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ApprovedTokenEntity,
  ContributionEntity,
  EvmOnEventContext,
  GiftEntity,
  GifterStats,
  PotEntity,
  StreamerPortfolio,
} from "envio";
import { onApprovedTokenSet, type ApprovedTokenSetEvent } from "../src/handlers/ApprovedTokens";
import { onGiftCreated, type GiftCreatedEvent } from "../src/handlers/Gifts";
import {
  onPotContributed,
  onPotCreated,
  type PotContributedEvent,
  type PotCreatedEvent,
} from "../src/handlers/Pots";

const TOKEN = "0x3000000000000000000000000000000000000003";
const FEED = "0x4000000000000000000000000000000000000004";
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
const ZERO_POLICY = "0x0000000000000000000000000000000000000000000000000000000000000000";
const GIFT_ID = "0x0000000000000000000000000000000000000000000000000000000000000001";
const POT_ID = "0x0000000000000000000000000000000000000000000000000000000000000b17";
const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const SENDER = "0x1000000000000000000000000000000000000001";
const AMOUNT = 1_000_000n;
const COST_BASIS = 12_340_000_000n; // raw 8-decimal basis
const PRICE_AT = 1_700_000_000n;

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const approvedTokens = new Map<string, ApprovedTokenEntity>();
  const gifts = new Map<string, GiftEntity>();
  const pots = new Map<string, PotEntity>();
  const contributions = new Map<string, ContributionEntity>();
  const portfolios = new Map<string, StreamerPortfolio>();
  const gifterStats = new Map<string, GifterStats>();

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
    PotEntity: ops(pots),
    ContributionEntity: ops(contributions),
    StreamerPortfolio: ops(portfolios),
    GifterStats: ops(gifterStats),
  } as unknown as EvmOnEventContext;

  return { context, approvedTokens, gifts, pots, contributions };
}

function approvedTokenSetEvent(decimals: bigint): ApprovedTokenSetEvent {
  return {
    eventName: "ApprovedTokenSet",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { token: TOKEN, enabled: true, feed: FEED, policyId: ZERO_POLICY, decimals },
  } as unknown as ApprovedTokenSetEvent;
}

function giftCreatedEvent(): GiftCreatedEvent {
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
      priceUpdatedAt: PRICE_AT,
      unlockTimestamp: 1_700_100_000n,
      expiryTimestamp: 1_700_400_000n,
      unlockType: 1n,
      platform: "twitch",
      handle: "kirakira",
      cardTheme: "gold",
      message: "gg",
      payToken: ZERO_ADDRESS,
      payAmount: 0n,
    },
    block: { number: 100, timestamp: 1_700_000_050, hash: "0x00" },
  } as unknown as GiftCreatedEvent;
}

function potCreatedEvent(): PotCreatedEvent {
  return {
    eventName: "PotCreated",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: {
      potId: POT_ID,
      token: TOKEN,
      handleHash: HANDLE_HASH,
      milestoneHash: ZERO_POLICY,
      expiry: 1_700_400_000n,
      costBasisUSD: 0n,
    },
  } as unknown as PotCreatedEvent;
}

function potContributedEvent(): PotContributedEvent {
  return {
    eventName: "PotContributed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, sender: SENDER, amount: AMOUNT, costBasisUSD: COST_BASIS, priceUpdatedAt: PRICE_AT, newTotal: AMOUNT },
  } as unknown as PotContributedEvent;
}

test("an 8-decimal registry entry persists 8 on gift, pot and contribution rows", async () => {
  const f = fakeContext();
  await onApprovedTokenSet({ event: approvedTokenSetEvent(8n), context: f.context });

  const registry = f.approvedTokens.get(TOKEN);
  assert.ok(registry, "registry row exists after ApprovedTokenSet");
  assert.equal(registry.decimals, 8);

  await onGiftCreated({ event: giftCreatedEvent(), context: f.context });
  assert.equal(f.gifts.get(GIFT_ID)?.tokenDecimals, 8, "gift row carries the token's decimals");

  await onPotCreated({ event: potCreatedEvent(), context: f.context });
  assert.equal(f.pots.get(POT_ID)?.tokenDecimals, 8, "pot row carries the token's decimals");

  await onPotContributed({ event: potContributedEvent(), context: f.context });
  assert.equal(f.contributions.get(`${POT_ID}-${SENDER}`)?.tokenDecimals, 8, "contribution row carries the token's decimals");
});

test("an 18-decimal registry entry takes the same path", async () => {
  const f = fakeContext();
  await onApprovedTokenSet({ event: approvedTokenSetEvent(18n), context: f.context });
  await onGiftCreated({ event: giftCreatedEvent(), context: f.context });
  assert.equal(f.gifts.get(GIFT_ID)?.tokenDecimals, 18);
});

test("deposits for tokens missing from the registry are rejected", async () => {
  const f = fakeContext();
  await assert.rejects(onGiftCreated({ event: giftCreatedEvent(), context: f.context }));
  await assert.rejects(onPotCreated({ event: potCreatedEvent(), context: f.context }));
});
