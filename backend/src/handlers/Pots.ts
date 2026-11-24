// StonkGiftEscrow pot handlers (Task 26): PotCreated seeds the pot row,
// PotContributed upserts the per-contributor stake keyed "{potId}-{sender}"
// and folds the pot's total and amount-weighted basis, PotClaimed settles
// the pot at the emitted payout, PotContributionRefunded zeroes the stake
// and subtracts it from the pot. Amounts stay in the chain's raw B20 units
// and the raw 8-decimal USD basis: this module never scales by the token's
// share multiplier. tokenDecimals comes from the ApprovedTokenSet registry
// row at pot creation (Task 38) and rides every contribution, so consumers
// format raw amounts at the token's own scale, never a fixed 1e18. Guards
// mirror the contract's own reverts (PotNotPending,
// NotContributor) so an illegal replay fails loudly instead of corrupting
// aggregates.

import type { EvmOnEventHandler, Global } from "envio";
import { applyGifterDelta } from "./GifterStats";

type EscrowEvents = Global["config"]["evm"]["contracts"]["StonkGiftEscrow"];

export type PotCreatedEvent = EscrowEvents["PotCreated"];
export type PotContributedEvent = EscrowEvents["PotContributed"];
export type PotClaimedEvent = EscrowEvents["PotClaimed"];
export type PotContributionRefundedEvent = EscrowEvents["PotContributionRefunded"];
export type PotMilestoneProposedEvent = EscrowEvents["PotMilestoneProposed"];
export type PotMilestoneDisputedEvent = EscrowEvents["PotMilestoneDisputed"];
export type PotMilestoneResolvedEvent = EscrowEvents["PotMilestoneResolved"];
export type PotMilestoneRejectedEvent = EscrowEvents["PotMilestoneRejected"];
export type PotDisputeBondReclaimedEvent = EscrowEvents["PotDisputeBondReclaimed"];

/** Row id for one contributor's stake in one pot. */
function contributionId(potId: string, contributor: string): string {
  return `${potId}-${contributor}`;
}

/** Amount-weighted blend of a stored basis with a new stake's basis. */
function blendBasis(oldBasis: bigint, oldAmount: bigint, newBasis: bigint, addedAmount: bigint, newAmount: bigint): bigint {
  return (oldBasis * oldAmount + newBasis * addedAmount) / newAmount;
}

/** Seed the pot row; the contract emits a zero basis at creation. */
export const onPotCreated: EvmOnEventHandler<PotCreatedEvent> = async ({ event, context }) => {
  const p = event.params;
  const approved = await context.ApprovedTokenEntity.getOrThrow(p.token);

  context.PotEntity.set({
    id: p.potId,
    status: "PENDING",
    token: p.token,
    tokenDecimals: approved.decimals,
    handleHash: p.handleHash,
    milestoneHash: p.milestoneHash,
    expiry: p.expiry,
    total: 0n,
    costBasisUSD: p.costBasisUSD,
    nftTokenId: undefined,
  });
};

/** Upsert the contributor's stake and follow the event's newTotal exactly. */
export const onPotContributed: EvmOnEventHandler<PotContributedEvent> = async ({ event, context }) => {
  const p = event.params;
  const pot = await context.PotEntity.getOrThrow(p.potId);

  const id = contributionId(p.potId, p.sender);
  const existing = await context.ContributionEntity.get(id);
  const oldAmount = existing?.amount ?? 0n;
  const oldBasis = existing?.costBasisUSD ?? 0n;
  const newAmount = oldAmount + p.amount;

  context.ContributionEntity.set({
    id,
    potId: p.potId,
    contributor: p.sender,
    tokenDecimals: pot.tokenDecimals,
    amount: newAmount,
    // mirrors the contract's blend: the old basis keeps the old stake's
    // weight, the new answer the added stake's; a refunded stake (old
    // amount zero) restarts at the new answer.
    costBasisUSD: blendBasis(oldBasis, oldAmount, p.costBasisUSD, p.amount, newAmount),
    priceUpdatedAt: p.priceUpdatedAt,
    refunded: false,
  });

  context.PotEntity.set({
    ...pot,
    total: p.newTotal,
    // ponytail: incremental blend floors once per event, so the stored
    // average can drift below the contract's claim-time weighted sum by
    // a few wei on non-divisible stakes; recompute from all live
    // contributions if a consumer ever needs bit-exact equality.
    costBasisUSD: blendBasis(pot.costBasisUSD, pot.total, p.costBasisUSD, p.amount, p.newTotal),
  });

  await applyGifterDelta(context, {
    handleHash: pot.handleHash,
    token: pot.token,
    sender: p.sender,
    tokenDecimals: pot.tokenDecimals,
    giftCountDelta: 0,
    amountDelta: p.amount,
    basisDelta: p.costBasisUSD,
    activityAt: p.priceUpdatedAt,
  });
};

/** Settle the pot: status CLAIMED, total records the emitted payout. */
export const onPotClaimed: EvmOnEventHandler<PotClaimedEvent> = async ({ event, context }) => {
  const p = event.params;
  const pot = await context.PotEntity.getOrThrow(p.potId);
  if (pot.status !== "PENDING") {
    throw new Error(`claim of pot ${p.potId} that is already ${pot.status}`);
  }

  context.PotEntity.set({
    ...pot,
    status: "CLAIMED",
    total: p.total,
    nftTokenId: p.nftTokenId,
  });
};

/** Zero the refunded stake and subtract it from the pot's live sums. */
export const onPotContributionRefunded: EvmOnEventHandler<PotContributionRefundedEvent> = async ({ event, context }) => {
  const p = event.params;
  const pot = await context.PotEntity.getOrThrow(p.potId);
  if (pot.status !== "PENDING") {
    throw new Error(`refund for pot ${p.potId} that is already ${pot.status}`);
  }

  const id = contributionId(p.potId, p.contributor);
  const contribution = await context.ContributionEntity.getOrThrow(id);
  if (contribution.amount === 0n) {
    throw new Error(`refund of contributor ${p.contributor} with no live stake in pot ${p.potId}`);
  }

  const newTotal = pot.total - p.amount;

  await applyGifterDelta(context, {
    handleHash: pot.handleHash,
    token: pot.token,
    sender: p.contributor,
    tokenDecimals: pot.tokenDecimals,
    giftCountDelta: 0,
    amountDelta: -p.amount,
    basisDelta: -contribution.costBasisUSD,
    activityAt: contribution.priceUpdatedAt,
  });

  context.ContributionEntity.set({ ...contribution, amount: 0n, refunded: true });
  context.PotEntity.set({
    ...pot,
    total: newTotal,
    // drop the refunded stake's weight from the pot's average; an empty
    // pot carries a zero basis, exactly what the contract reports.
    costBasisUSD:
      newTotal === 0n
        ? 0n
        : (pot.costBasisUSD * pot.total - contribution.costBasisUSD * contribution.amount) / newTotal,
  });
};

// Optimistic pot milestones (F1): propose seeds the row with the frozen
// recipient and proof link, dispute stakes the bond and escalates,
// finalize resolves an undisputed proposal, and the signer's rejection
// refunds the bond. Guards mirror the contract's stage checks so an
// illegal transition fails loudly. Pot arithmetic never changes here:
// an upheld claim's folded bond arrives inside PotClaimed.total.

/** Seed the milestone row; the pot itself must already exist. */
export const onPotMilestoneProposed: EvmOnEventHandler<PotMilestoneProposedEvent> = async ({ event, context }) => {
  const p = event.params;
  await context.PotEntity.getOrThrow(p.potId);

  context.PotMilestoneEntity.set({
    id: p.potId,
    stage: "PROPOSED",
    proposer: p.proposer,
    recipient: p.recipient,
    disputer: undefined,
    challengeDeadline: p.challengeDeadline,
    bond: 0n,
    proofURI: p.proofURI,
  });
};

/** Escalate to the signer: only a PROPOSED milestone can be disputed. */
export const onPotMilestoneDisputed: EvmOnEventHandler<PotMilestoneDisputedEvent> = async ({ event, context }) => {
  const p = event.params;
  const milestone = await context.PotMilestoneEntity.getOrThrow(p.potId);
  if (milestone.stage !== "PROPOSED") {
    throw new Error(`dispute of pot ${p.potId} whose milestone is ${milestone.stage}`);
  }

  context.PotMilestoneEntity.set({
    ...milestone,
    stage: "DISPUTED",
    disputer: p.disputer,
    bond: p.bond,
  });
};

/** Resolve an undisputed proposal; a disputed one can never finalize. */
export const onPotMilestoneResolved: EvmOnEventHandler<PotMilestoneResolvedEvent> = async ({ event, context }) => {
  const p = event.params;
  const milestone = await context.PotMilestoneEntity.getOrThrow(p.potId);
  if (milestone.stage !== "PROPOSED") {
    throw new Error(`resolution of pot ${p.potId} whose milestone is ${milestone.stage}`);
  }

  context.PotMilestoneEntity.set({ ...milestone, stage: "RESOLVED" });
};

/** Signer rejection: the whistleblower's bond is refunded in full. */
export const onPotMilestoneRejected: EvmOnEventHandler<PotMilestoneRejectedEvent> = async ({ event, context }) => {
  const p = event.params;
  const milestone = await context.PotMilestoneEntity.getOrThrow(p.potId);
  if (milestone.stage !== "DISPUTED") {
    throw new Error(`rejection of pot ${p.potId} whose milestone is ${milestone.stage}`);
  }

  context.PotMilestoneEntity.set({ ...milestone, stage: "REJECTED", bond: 0n });
};

/** Expiry reclaim without a signer ruling: bond zeroed, stage untouched. */
export const onPotDisputeBondReclaimed: EvmOnEventHandler<PotDisputeBondReclaimedEvent> = async ({ event, context }) => {
  const p = event.params;
  const milestone = await context.PotMilestoneEntity.getOrThrow(p.potId);
  if (milestone.stage !== "DISPUTED") {
    throw new Error(`bond reclaim of pot ${p.potId} whose milestone is ${milestone.stage}`);
  }

  context.PotMilestoneEntity.set({ ...milestone, bond: 0n });
};
