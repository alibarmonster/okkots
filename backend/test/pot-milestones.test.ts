// F1 check: replay fake optimistic-milestone events through the handlers
// against an in-memory entity store and assert the milestone row mirrors
// the escrow's stage machine: propose seeds the frozen recipient, proof
// link and challenge deadline; dispute stakes the bond and escalates; an
// undisputed proposal resolves; a disputed one can never resolve but a
// signer rejection refunds the bond; and illegal transitions (dispute or
// resolve before any proposal, double dispute, resolve after dispute)
// fail loudly exactly like the contract reverts. The fake payload omits
// block/transaction, matching the handlers' event-params-only reads.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvmOnEventContext, PotEntity, PotMilestoneEntity } from "envio";
import { onApprovedTokenSet, type ApprovedTokenSetEvent } from "../src/handlers/ApprovedTokens";
import {
  onPotCreated,
  onPotDisputeBondReclaimed,
  onPotMilestoneDisputed,
  onPotMilestoneProposed,
  onPotMilestoneRejected,
  onPotMilestoneResolved,
  type PotCreatedEvent,
  type PotDisputeBondReclaimedEvent,
  type PotMilestoneDisputedEvent,
  type PotMilestoneProposedEvent,
  type PotMilestoneRejectedEvent,
  type PotMilestoneResolvedEvent,
} from "../src/handlers/Pots";

const POT_ID = "0x0000000000000000000000000000000000000000000000000000000000000b17";
const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const MILESTONE_HASH = "0x0000000000000000000000000000000000000000000000000000000000000ff5";
const TOKEN = "0x3000000000000000000000000000000000000003";
const RECIPIENT = "0x2000000000000000000000000000000000000002";
const PROPOSER = "0xd40000000000000000000000000000000000000f";
const DISPUTER = "0xa10000000000000000000000000000000000000c";
const PROOF = "ipfs://clip-of-the-boss-kill";
const DEADLINE = 1_700_001_800n;
const BOND = 150_000n;

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const milestones = new Map<string, PotMilestoneEntity>();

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
    PotEntity: ops(new Map<string, PotEntity>()),
    PotMilestoneEntity: ops(milestones),
  } as unknown as EvmOnEventContext;

  return { context, milestones };
}

/** Seed the registry row and the pot the milestone belongs to. */
async function seedPot(context: EvmOnEventContext) {
  await onApprovedTokenSet({
    event: {
      eventName: "ApprovedTokenSet",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { token: TOKEN, enabled: true, feed: TOKEN, policyId: `0x${"0".repeat(64)}`, decimals: 18n },
    } as unknown as ApprovedTokenSetEvent,
    context,
  });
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
}

function proposedEvent(): PotMilestoneProposedEvent {
  return {
    eventName: "PotMilestoneProposed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, proposer: PROPOSER, recipient: RECIPIENT, proofURI: PROOF, challengeDeadline: DEADLINE },
  } as unknown as PotMilestoneProposedEvent;
}

function disputedEvent(): PotMilestoneDisputedEvent {
  return {
    eventName: "PotMilestoneDisputed",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, disputer: DISPUTER, bond: BOND },
  } as unknown as PotMilestoneDisputedEvent;
}

function resolvedEvent(): PotMilestoneResolvedEvent {
  return {
    eventName: "PotMilestoneResolved",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID },
  } as unknown as PotMilestoneResolvedEvent;
}

function rejectedEvent(): PotMilestoneRejectedEvent {
  return {
    eventName: "PotMilestoneRejected",
    contractName: "StonkGiftEscrow",
    chainId: 84532,
    params: { potId: POT_ID, disputer: DISPUTER, bond: BOND },
  } as unknown as PotMilestoneRejectedEvent;
}

test("propose seeds the frozen recipient, proof and deadline", async () => {
  const { context, milestones } = fakeContext();
  await seedPot(context);

  await onPotMilestoneProposed({ event: proposedEvent(), context });

  const row = milestones.get(POT_ID);
  assert.equal(row?.stage, "PROPOSED");
  assert.equal(row?.proposer, PROPOSER);
  assert.equal(row?.recipient, RECIPIENT);
  assert.equal(row?.proofURI, PROOF);
  assert.equal(row?.challengeDeadline, DEADLINE);
  assert.equal(row?.bond, 0n);
  assert.equal(row?.disputer, undefined);
});

test("undisputed proposal resolves", async () => {
  const { context, milestones } = fakeContext();
  await seedPot(context);
  await onPotMilestoneProposed({ event: proposedEvent(), context });

  await onPotMilestoneResolved({ event: resolvedEvent(), context });
  assert.equal(milestones.get(POT_ID)?.stage, "RESOLVED");
});

test("dispute stakes the bond and blocks resolution; rejection refunds it", async () => {
  const { context, milestones } = fakeContext();
  await seedPot(context);
  await onPotMilestoneProposed({ event: proposedEvent(), context });

  await onPotMilestoneDisputed({ event: disputedEvent(), context });
  const disputed = milestones.get(POT_ID);
  assert.equal(disputed?.stage, "DISPUTED");
  assert.equal(disputed?.disputer, DISPUTER);
  assert.equal(disputed?.bond, BOND);

  // a disputed milestone can never finalize
  await assert.rejects(onPotMilestoneResolved({ event: resolvedEvent(), context }), /DISPUTED/);
  // nor be disputed twice
  await assert.rejects(onPotMilestoneDisputed({ event: disputedEvent(), context }), /DISPUTED/);

  await onPotMilestoneRejected({ event: rejectedEvent(), context });
  const rejected = milestones.get(POT_ID);
  assert.equal(rejected?.stage, "REJECTED");
  assert.equal(rejected?.bond, 0n);
});

test("expiry reclaim zeroes the bond without touching the stage", async () => {
  const { context, milestones } = fakeContext();
  await seedPot(context);
  await onPotMilestoneProposed({ event: proposedEvent(), context });
  await onPotMilestoneDisputed({ event: disputedEvent(), context });

  await onPotDisputeBondReclaimed({
    event: {
      eventName: "PotDisputeBondReclaimed",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { potId: POT_ID, disputer: DISPUTER, bond: BOND },
    } as unknown as PotDisputeBondReclaimedEvent,
    context,
  });

  const row = milestones.get(POT_ID);
  assert.equal(row?.stage, "DISPUTED");
  assert.equal(row?.bond, 0n);
});

test("transitions before any proposal fail loudly", async () => {
  const { context } = fakeContext();
  await seedPot(context);

  await assert.rejects(onPotMilestoneDisputed({ event: disputedEvent(), context }), /no entity/);
  await assert.rejects(onPotMilestoneResolved({ event: resolvedEvent(), context }), /no entity/);
  await assert.rejects(onPotMilestoneRejected({ event: rejectedEvent(), context }), /no entity/);
});
