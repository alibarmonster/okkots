// Task 26 check: replay fake pot events through the handlers against an
// in-memory entity store and assert pot and contribution rows mirror the
// escrow's own state machine: three contributors sum exactly, a repeat
// contribution blends its basis amount-weighted, a refund zeroes the
// contributor's stake before the claim pays only what is still at stake,
// and illegal replays (second claim, second refund, refund after claim)
// are rejected exactly like the contract reverts. The fake payload omits
// block/transaction (the handlers never read them) and is cast into the
// codegen event types. The token's registry row (Task 38) is seeded by
// replaying an ApprovedTokenSet with 18 decimals, matching these 18-dec
// fixtures. Uses node:test via `npm test`.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { ApprovedTokenEntity, ContributionEntity, EvmOnEventContext, PotEntity } from "envio";
import { onApprovedTokenSet, type ApprovedTokenSetEvent } from "../src/handlers/ApprovedTokens";
import {
  onPotClaimed,
  onPotContributionRefunded,
  onPotContributed,
  onPotCreated,
  type PotClaimedEvent,
  type PotContributionRefundedEvent,
  type PotContributedEvent,
  type PotCreatedEvent,
} from "../src/handlers/Pots";

// Raw chain values: amounts are raw B20 units, costBasisUSD is the raw
// 8-decimal basis. Handlers must store them unscaled.
const POT_ID = "0x0000000000000000000000000000000000000000000000000000000000000b17";
const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const MILESTONE_HASH = "0x0000000000000000000000000000000000000000000000000000000000000ff5";
const TOKEN = "0x3000000000000000000000000000000000000003";
const RECIPIENT = "0x2000000000000000000000000000000000000002";
const ALICE = "0xa10000000000000000000000000000000000000c";
const BOB = "0xb20000000000000000000000000000000000000d";
const CAROL = "0xc30000000000000000000000000000000000000e";
const EXPIRY = 1_700_400_000n;
const PRICE_AT = 1_700_000_000n;

// Amounts and bases chosen so every amount-weighted blend divides
// exactly: assertions can compare bigint equality, never tolerance.
const ALICE_AMOUNT = 1_000_000n;
const ALICE_BASIS_1 = 10_000_000_000n;
const ALICE_TOPUP = 1_000_000n;
const ALICE_BASIS_2 = 20_000_000_000n;
const BOB_AMOUNT = 4_000_000n;
const BOB_BASIS = 12_000_000_000n;
const CAROL_AMOUNT = 2_000_000n;
const CAROL_BASIS = 25_000_000_000n;
// Repeat contribution blends alice's basis to 15_000_000_000n; the pot's
// amount-weighted average over all live stakes is 16_000_000_000n.
const ALICE_BLENDED = 15_000_000_000n;
const POT_BASIS = 16_000_000_000n;

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const approvedTokens = new Map<string, ApprovedTokenEntity>();
  const pots = new Map<string, PotEntity>();
  const contributions = new Map<string, ContributionEntity>();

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
    PotEntity: ops(pots),
    ContributionEntity: ops(contributions),
    GifterStats: ops(new Map()),
  } as unknown as EvmOnEventContext;

  return { context, pots, contributions };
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

function potCreatedEvent(): PotCreatedEvent {
  return {
    eventName: "PotCreated",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: {
      potId: POT_ID,
      token: TOKEN,
      handleHash: HANDLE_HASH,
      milestoneHash: MILESTONE_HASH,
      expiry: EXPIRY,
      costBasisUSD: 0n,
    },
  } as unknown as PotCreatedEvent;
}

function potContributedEvent(sender: string, amount: bigint, costBasisUSD: bigint, newTotal: bigint): PotContributedEvent {
  return {
    eventName: "PotContributed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, sender, amount, costBasisUSD, priceUpdatedAt: PRICE_AT, newTotal },
  } as unknown as PotContributedEvent;
}

function potClaimedEvent(total: bigint): PotClaimedEvent {
  return {
    eventName: "PotClaimed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, recipient: RECIPIENT, nftTokenId: 7n, total },
  } as unknown as PotClaimedEvent;
}

function potRefundedEvent(contributor: string, amount: bigint): PotContributionRefundedEvent {
  return {
    eventName: "PotContributionRefunded",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, contributor, amount },
  } as unknown as PotContributionRefundedEvent;
}

test("three contributors sum exactly, then the claim settles the payout", async () => {
  const f = fakeContext();
  await seedRegistry(f.context, 18n);
  await onPotCreated({ event: potCreatedEvent(), context: f.context });

  const fresh = f.pots.get(POT_ID);
  assert.ok(fresh, "pot row exists after creation");
  assert.equal(fresh.status, "PENDING");
  assert.equal(fresh.token, TOKEN);
  assert.equal(fresh.handleHash, HANDLE_HASH);
  assert.equal(fresh.milestoneHash, MILESTONE_HASH);
  assert.equal(fresh.expiry, EXPIRY);
  assert.equal(fresh.total, 0n);
  assert.equal(fresh.costBasisUSD, 0n);
  assert.equal(fresh.nftTokenId, undefined);

  await onPotContributed({ event: potContributedEvent(ALICE, ALICE_AMOUNT, ALICE_BASIS_1, ALICE_AMOUNT), context: f.context });
  // alice joins again right away: same potId-sender row, blended basis
  await onPotContributed({ event: potContributedEvent(ALICE, ALICE_TOPUP, ALICE_BASIS_2, ALICE_AMOUNT + ALICE_TOPUP), context: f.context });
  await onPotContributed({ event: potContributedEvent(BOB, BOB_AMOUNT, BOB_BASIS, ALICE_AMOUNT + ALICE_TOPUP + BOB_AMOUNT), context: f.context });
  await onPotContributed({ event: potContributedEvent(CAROL, CAROL_AMOUNT, CAROL_BASIS, ALICE_AMOUNT + ALICE_TOPUP + BOB_AMOUNT + CAROL_AMOUNT), context: f.context });

  const pot = f.pots.get(POT_ID);
  assert.ok(pot, "pot row exists after contributions");
  const liveTotal = ALICE_AMOUNT + ALICE_TOPUP + BOB_AMOUNT + CAROL_AMOUNT;
  assert.equal(pot.total, liveTotal, "total follows the event's newTotal exactly");
  assert.equal(pot.costBasisUSD, POT_BASIS, "pot basis is the amount-weighted average of live stakes");

  const alice = f.contributions.get(`${POT_ID}-${ALICE}`);
  assert.ok(alice, "alice's contribution row exists");
  assert.equal(alice.amount, ALICE_AMOUNT + ALICE_TOPUP, "repeat contribution upserts, not duplicates");
  assert.equal(alice.costBasisUSD, ALICE_BLENDED, "repeat contribution blends the stored basis");
  assert.equal(alice.priceUpdatedAt, PRICE_AT);
  assert.equal(alice.refunded, false);
  assert.equal(alice.contributor, ALICE);
  assert.equal(alice.potId, POT_ID);

  assert.equal(f.contributions.get(`${POT_ID}-${BOB}`)?.amount, BOB_AMOUNT);
  assert.equal(f.contributions.get(`${POT_ID}-${CAROL}`)?.amount, CAROL_AMOUNT);
  assert.equal(f.contributions.size, 3, "one row per contributor, keyed potId-sender");

  const payout = liveTotal;
  await onPotClaimed({ event: potClaimedEvent(payout), context: f.context });

  const claimed = f.pots.get(POT_ID);
  assert.ok(claimed, "pot row exists after claim");
  assert.equal(claimed.status, "CLAIMED");
  assert.equal(claimed.total, payout, "claim records the payout");
  assert.equal(claimed.nftTokenId, 7n);
  assert.equal(f.contributions.get(`${POT_ID}-${ALICE}`)?.refunded, false, "claim never marks live stakes refunded");

  // the contract reverts a second claim with PotNotPending; the handler must too
  await assert.rejects(onPotClaimed({ event: potClaimedEvent(payout), context: f.context }));
});

test("refund then claim: payout holds only the stakes still in the pot", async () => {
  const f = fakeContext();
  await seedRegistry(f.context, 18n);
  await onPotCreated({ event: potCreatedEvent(), context: f.context });
  await onPotContributed({ event: potContributedEvent(ALICE, ALICE_AMOUNT, ALICE_BASIS_1, ALICE_AMOUNT), context: f.context });
  await onPotContributed({ event: potContributedEvent(BOB, 3_000_000n, 12_000_000_000n, 4_000_000n), context: f.context });

  await onPotContributionRefunded({ event: potRefundedEvent(ALICE, ALICE_AMOUNT), context: f.context });

  const refunded = f.contributions.get(`${POT_ID}-${ALICE}`);
  assert.ok(refunded, "alice's contribution row exists after refund");
  assert.equal(refunded.amount, 0n, "refund zeroes the stake, mirroring the contract's storage");
  assert.equal(refunded.refunded, true);

  const afterRefund = f.pots.get(POT_ID);
  assert.ok(afterRefund, "pot row exists after refund");
  assert.equal(afterRefund.status, "PENDING", "refund never settles the pot");
  assert.equal(afterRefund.total, 3_000_000n, "refund subtracts exactly the refunded amount");
  assert.equal(afterRefund.costBasisUSD, 12_000_000_000n, "pot basis drops alice's weight");

  // the contract reverts a second refund with NotContributor; the handler must too
  await assert.rejects(onPotContributionRefunded({ event: potRefundedEvent(ALICE, ALICE_AMOUNT), context: f.context }));

  await onPotClaimed({ event: potClaimedEvent(3_000_000n), context: f.context });

  const claimed = f.pots.get(POT_ID);
  assert.ok(claimed, "pot row exists after claim");
  assert.equal(claimed.status, "CLAIMED");
  assert.equal(claimed.total, 3_000_000n, "payout never double-counts the refunded stake");
  assert.equal(claimed.nftTokenId, 7n);

  // the contract reverts refunds after claim with PotNotPending; the handler must too
  await assert.rejects(onPotContributionRefunded({ event: potRefundedEvent(BOB, 3_000_000n), context: f.context }));
  // and a second claim with PotNotPending
  await assert.rejects(onPotClaimed({ event: potClaimedEvent(3_000_000n), context: f.context }));
});

test("events for unknown pots and contributors are rejected", async () => {
  const f = fakeContext();
  await assert.rejects(onPotContributed({ event: potContributedEvent(ALICE, ALICE_AMOUNT, ALICE_BASIS_1, ALICE_AMOUNT), context: f.context }));
  await assert.rejects(onPotClaimed({ event: potClaimedEvent(0n), context: f.context }));
  await assert.rejects(onPotContributionRefunded({ event: potRefundedEvent(ALICE, ALICE_AMOUNT), context: f.context }));
});
