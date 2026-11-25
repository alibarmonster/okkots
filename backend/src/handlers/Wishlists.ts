// F9 streamer stock wishlist: mirrors the escrow's StockWishlisted
// event into one row per handle hash, so the web layer never needs a
// direct chain read for the preselect. The escrow only emits this after
// the trusted signer's voucher checked out, so the row needs no further
// validation here. A zero token is a clear and is stored verbatim: the
// web layer treats it like a missing row.

import type { EvmOnEventHandler, Global } from "envio";

type EscrowEvents = Global["config"]["evm"]["contracts"]["StonkGiftEscrow"];

export type StockWishlistedEvent = EscrowEvents["StockWishlisted"];

/** Upsert the handle's wishlist row with the event's token verbatim. */
export const onStockWishlisted: EvmOnEventHandler<StockWishlistedEvent> = async ({ event, context }) => {
  const p = event.params;

  context.StreamerWishlist.set({
    id: p.handleHash,
    handleHash: p.handleHash,
    token: p.token,
  });
};
