// Okkots username registry: mirrors OkkotsNames events into one Creator
// row per username. NameRegistered seeds the row; ProfileUpdated carries
// only the name hash, so it finds the row through the handleHash index
// and rewrites displayName and bio, keeping owner and createdAt.

import type { EvmOnEventHandler, Global } from "envio";

type NamesEvents = Global["config"]["evm"]["contracts"]["OkkotsNames"];

export type NameRegisteredEvent = NamesEvents["NameRegistered"];
export type ProfileUpdatedEvent = NamesEvents["ProfileUpdated"];

/** Create the creator row keyed by the username. */
export const onNameRegistered: EvmOnEventHandler<NameRegisteredEvent> = async ({ event, context }) => {
  const p = event.params;

  context.Creator.set({
    id: p.name,
    name: p.name,
    owner: p.owner,
    handleHash: p.nameHash,
    displayName: p.displayName,
    bio: p.bio,
    createdAt: BigInt(event.block.timestamp),
  });
};

/** Rewrite the profile text; an unknown name hash is ignored. */
export const onProfileUpdated: EvmOnEventHandler<ProfileUpdatedEvent> = async ({ event, context }) => {
  const p = event.params;

  const [row] = await context.Creator.getWhere({ handleHash: { _eq: p.nameHash } });
  if (row === undefined) return;

  context.Creator.set({ ...row, displayName: p.displayName, bio: p.bio });
};
