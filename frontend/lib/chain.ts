// Chain wiring shared by every surface: Base by default (matching the
// indexer's config.yaml), one read-only viem client, and escrow address
// resolution that fails loudly so the UI can show a notice instead of
// guessing an address.
import { createPublicClient, http, type Address } from "viem";
import { base } from "viem/chains";

export type { Address };

/** Chain the app reads from; Base mainnet, chain id 8453. */
export const chain = base;

/** Configured chain id from NEXT_PUBLIC_CHAIN_ID when positive, else Base mainnet (8453). */
export function getChainId(): number {
  const raw = process.env.NEXT_PUBLIC_CHAIN_ID;
  if (!raw) return chain.id;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : chain.id;
}

function makeClient() {
  const rpc = process.env.NEXT_PUBLIC_RPC_URL;
  return createPublicClient({ chain, transport: rpc ? http(rpc) : http() });
}

/** Concrete viem client type bound to `chain`, for parameter annotations. */
export type Client = ReturnType<typeof makeClient>;

/**
 * Escrow contract address from the environment.
 * @returns The configured `0x` address.
 * @throws Error when NEXT_PUBLIC_ESCROW_ADDRESS is unset, so the calling
 *         surface renders a "chain not wired" notice.
 */
export function getEscrowAddress(): Address {
  const address = process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  if (!address) {
    throw new Error("escrow address not configured: set NEXT_PUBLIC_ESCROW_ADDRESS");
  }
  return address as Address;
}

let client: Client | undefined;

/**
 * Shared read-only viem client over Base.
 * @returns Cached public client; custom RPC via NEXT_PUBLIC_RPC_URL.
 */
export function getPublicClient(): Client {
  client ??= makeClient();
  return client;
}
