// StonkGiftEscrow approved-token registry handler (Task 38): the
// ApprovedTokenSet event is the indexer's only source for a token's own
// decimals — the escrow reads IB20(token).decimals() and re-emits it,
// because gift and pot events carry raw units without repeating it.
// Gift and pot handlers look the row up when a deposit lands, so raw
// amounts stay raw and never get scaled by a fixed 1e18. Disabling a
// token keeps its row: its existing gifts stay claimable and refundable,
// and their decimals must still resolve.

import type { EvmOnEventHandler, Global } from "envio";

type EscrowEvents = Global["config"]["evm"]["contracts"]["StonkGiftEscrow"];

export type ApprovedTokenSetEvent = EscrowEvents["ApprovedTokenSet"];

/** Upsert the registry row keyed by the token address. */
export const onApprovedTokenSet: EvmOnEventHandler<ApprovedTokenSetEvent> = async ({ event, context }) => {
  const p = event.params;

  context.ApprovedTokenEntity.set({
    id: p.token,
    decimals: Number(p.decimals),
  });
};
