// ERC-7677 / EIP-5792 paymaster claim helper (F8): attaches the Builder
// Code suffix to the claim call data, checks whether the connected wallet
// advertises `paymasterService` capabilities for the active chain when
// `/api/claim` reports `sponsored: true`, and submits via `wallet_sendCalls`
// pointing at `/api/paymaster`. EOA wallets without EIP-5792 fall back to
// a plain `eth_sendTransaction` with an honest notice.
import { type Address } from "./chain";
import { withBuilderCode } from "./escrow";

export interface EthereumProvider {
  request(args: { method: string; params?: unknown[] }): Promise<unknown>;
}

export interface ClaimCallRequest {
  ethereum: EthereumProvider;
  from: Address;
  to: Address;
  data: `0x${string}`;
  chainId: number;
  sponsored: boolean;
  paymasterUrl: string;
}

export interface ClaimCallResult {
  txHash: `0x${string}`;
  mode: "sponsored" | "plain-fallback" | "plain";
}

function supportsPaymaster(capabilities: unknown, chainId: number): boolean {
  if (!capabilities || typeof capabilities !== "object") return false;
  const map = capabilities as Record<string, unknown>;
  const hexKey = `0x${chainId.toString(16)}`;
  const decKey = String(chainId);
  const entry =
    (map[hexKey] ??
      map[hexKey.toLowerCase()] ??
      map[hexKey.toUpperCase()] ??
      map[decKey]) as { paymasterService?: { supported?: boolean } } | undefined;
  return Boolean(entry?.paymasterService?.supported);
}

/**
 * Submits a signed claim through EIP-5792 `wallet_sendCalls` with the
 * ERC-7677 paymaster proxy when `sponsored` is true and the wallet supports
 * `paymasterService`; otherwise sends a plain `eth_sendTransaction`.
 */
export async function submitClaimCall({
  ethereum,
  from,
  to,
  data,
  chainId,
  sponsored,
  paymasterUrl,
}: ClaimCallRequest): Promise<ClaimCallResult> {
  const suffixed = withBuilderCode({ from, to, data });
  const callData = suffixed.data ?? data;

  if (sponsored) {
    let capable = false;
    try {
      const capabilities = await ethereum.request({
        method: "wallet_getCapabilities",
        params: [from],
      });
      capable = supportsPaymaster(capabilities, chainId);
    } catch {
      capable = false;
    }

    if (capable) {
      const chainHex = `0x${chainId.toString(16)}`;
      const res = await ethereum.request({
        method: "wallet_sendCalls",
        params: [
          {
            version: "1.0",
            chainId: chainHex,
            from,
            calls: [{ to, data: callData, value: "0x0" }],
            capabilities: { paymasterService: { url: paymasterUrl } },
          },
        ],
      });
      const id =
        typeof res === "string"
          ? res
          : ((res as { id?: string } | null)?.id ?? "");
      if (!id) throw new Error("wallet_sendCalls returned no batch id");
      return { txHash: id as `0x${string}`, mode: "sponsored" };
    }
  }

  const hash = (await ethereum.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data: callData }],
  })) as `0x${string}`;
  return { txHash: hash, mode: sponsored ? "plain-fallback" : "plain" };
}
