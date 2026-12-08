// Shared gas relayer for API routes: one RELAYER_PK wallet that submits
// transactions on behalf of users. It fails closed when unconfigured or
// when its ETH balance falls under a floor, so routes never half-send.
import { createPublicClient, createWalletClient, defineChain, http, nonceManager, type Chain, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { type Address, getChainId } from "../chain";

/** Minimum relayer ETH balance (0.005 ETH) below which routes refuse to send. */
export const RELAYER_MIN_BALANCE_WEI = 5_000_000_000_000_000n;

export interface Relayer {
  address: Address;
  send(tx: { to: Address; data: Hex }): Promise<Hex>;
  /** @throws Error("transaction reverted") when the receipt is reverted. */
  waitForSuccess(hash: Hex): Promise<void>;
}

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function rpcUrl(chainId: number): string {
  return process.env.NEXT_PUBLIC_RPC_URL || (chainId === 84532 ? "https://sepolia.base.org" : "https://mainnet.base.org");
}

/** viem chain for the relayer's RPC (NEXT_PUBLIC_RPC_URL, else the public Base RPC). */
export function relayChain(chainId: number = getChainId()): Chain {
  return defineChain({
    id: chainId,
    name: `base-${chainId}`,
    nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
    rpcUrls: { default: { http: [rpcUrl(chainId)] } },
  });
}

/**
 * Builds the relayer from RELAYER_PK after checking its ETH balance.
 * @param readBalance Balance reader; defaults to a public client's getBalance.
 * @returns The relayer, or a 503 Response when unconfigured or low on gas.
 */
export async function requireRelayer(
  readBalance?: (address: Address) => Promise<bigint>,
): Promise<Relayer | Response> {
  const pk = process.env.RELAYER_PK as Hex | undefined;
  if (!pk) return json(503, { error: "relayer not configured: set RELAYER_PK" });

  // Never echo the raw error below: the key-parsing path can quote RELAYER_PK.
  let account: ReturnType<typeof privateKeyToAccount>;
  try {
    account = privateKeyToAccount(pk, { nonceManager });
  } catch {
    return json(503, { error: "relayer misconfigured: RELAYER_PK is not a valid private key" });
  }
  const chainId = getChainId();
  const chain = relayChain(chainId);
  const transport = http(rpcUrl(chainId));
  const publicClient = createPublicClient({ chain, transport });

  let balance: bigint;
  try {
    balance = await (readBalance ?? ((a: Address) => publicClient.getBalance({ address: a })))(account.address);
  } catch {
    return json(503, { error: "relayer unavailable: could not read its balance" });
  }
  if (balance < RELAYER_MIN_BALANCE_WEI) {
    return json(503, { error: "the relayer is low on gas — try again later" });
  }

  const wallet = createWalletClient({ account, chain, transport });
  return {
    address: account.address,
    send: (tx) => wallet.sendTransaction({ account, chain, to: tx.to, data: tx.data }),
    async waitForSuccess(hash) {
      const receipt = await publicClient.waitForTransactionReceipt({ hash });
      if (receipt.status !== "success") throw new Error("transaction reverted");
    },
  };
}
