// Injected-wallet (window.ethereum) helpers: put it on the app's chain and
// sign typed data with it.
import { base, baseSepolia } from "viem/chains";

import type { Address } from "./chain";
import type { EthereumProvider } from "./paymaster";
import type { SignTypedData } from "./typed-data";

const CHAIN_NOT_ADDED = 4902;

/**
 * Switches the wallet to `chainId`, adding the chain first when it is unknown.
 * @throws Whatever the wallet throws otherwise (a 4001 rejection included).
 */
export async function ensureInjectedChain(ethereum: EthereumProvider, chainId: number): Promise<void> {
  const hexId = "0x" + chainId.toString(16);
  const switchChain = () => ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hexId }] });
  try {
    await switchChain();
  } catch (e) {
    if ((e as { code?: number } | null)?.code !== CHAIN_NOT_ADDED) throw e;
    const chain = chainId === baseSepolia.id ? baseSepolia : base;
    await ethereum.request({
      method: "wallet_addEthereumChain",
      params: [
        {
          chainId: hexId,
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: chain.rpcUrls.default.http,
          blockExplorerUrls: chain.blockExplorers ? [chain.blockExplorers.default.url] : [],
        },
      ],
    });
    await switchChain();
  }
}

/** A typed-data signer backed by the injected wallet's `from` account. */
export function injectedSigner(ethereum: EthereumProvider, from: Address): SignTypedData {
  return async (payload) =>
    (await ethereum.request({ method: "eth_signTypedData_v4", params: [from, JSON.stringify(payload)] })) as `0x${string}`;
}
