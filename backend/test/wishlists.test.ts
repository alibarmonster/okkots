// F9 check: replay fake StockWishlisted events through the wishlist
// handler against an in-memory entity store and assert the row mirrors
// the escrow's advisory wishlist — set stores the token verbatim keyed by
// handle hash, a later event for the same handle replaces it, a zero
// token clear is stored verbatim, and one handle's row never touches
// another's. The fake payload omits block/transaction, matching the
// handlers' event-params-only reads.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { EvmOnEventContext, StreamerWishlist } from "envio";
import { onStockWishlisted, type StockWishlistedEvent } from "../src/handlers/Wishlists";

const HANDLE_HASH = "0x00000000000000000000000000000000000000000000000000000000000000aa";
const OTHER_HASH = "0x00000000000000000000000000000000000000000000000000000000000000bb";
const NVDA = "0x3000000000000000000000000000000000000003";
const SPY = "0x4000000000000000000000000000000000000004";
const ZERO = "0x0000000000000000000000000000000000000000";

/** In-memory stand-in for the envio handler context. */
function fakeContext() {
  const wishlists = new Map<string, StreamerWishlist>();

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
    StreamerWishlist: ops(wishlists),
  } as unknown as EvmOnEventContext;

  return { context, wishlists };
}

/** Replay one StockWishlisted event through the handler. */
async function wishlist(context: EvmOnEventContext, handleHash: string, token: string) {
  await onStockWishlisted({
    event: {
      eventName: "StockWishlisted",
      contractName: "StonkGiftEscrow",
      chainId: 84532,
      params: { handleHash, token },
    } as unknown as StockWishlistedEvent,
    context,
  });
}

test("wishlist set stores the token verbatim keyed by handle hash", async () => {
  const { context, wishlists } = fakeContext();
  await wishlist(context, HANDLE_HASH, NVDA);

  const row = wishlists.get(HANDLE_HASH);
  assert.ok(row !== undefined, "no wishlist row after the event");
  assert.equal(row.id, HANDLE_HASH);
  assert.equal(row.handleHash, HANDLE_HASH);
  assert.equal(row.token, NVDA);
});

test("a later wishlist event replaces the handle's token", async () => {
  const { context } = fakeContext();
  await wishlist(context, HANDLE_HASH, NVDA);
  await wishlist(context, HANDLE_HASH, SPY);

  const row = await context.StreamerWishlist.get(HANDLE_HASH);
  assert.equal(row?.token, SPY);
});

test("a zero token clear is stored verbatim, not dropped", async () => {
  const { context } = fakeContext();
  await wishlist(context, HANDLE_HASH, NVDA);
  await wishlist(context, HANDLE_HASH, ZERO);

  const row = await context.StreamerWishlist.get(HANDLE_HASH);
  assert.ok(row !== undefined, "clear dropped the row entirely");
  assert.equal(row.token, ZERO);
});

test("one handle's wishlist never touches another's", async () => {
  const { context } = fakeContext();
  await wishlist(context, HANDLE_HASH, NVDA);
  await wishlist(context, OTHER_HASH, SPY);

  assert.equal((await context.StreamerWishlist.get(HANDLE_HASH))?.token, NVDA);
  assert.equal((await context.StreamerWishlist.get(OTHER_HASH))?.token, SPY);
});
