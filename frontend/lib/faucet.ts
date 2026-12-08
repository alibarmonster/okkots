// Client helper for the once-per-account test USDC faucet (no React).
import { type Hex } from "viem";

/** Faucet grant: 50 mockUSDC (6 decimals). */
export const FAUCET_AMOUNT = 50_000_000n;
/** Privy custom-metadata flag marking an account as already funded. */
export const FAUCET_FLAG = "okkotsFaucet";
/** Window event fired after a grant so balance readers refetch. */
export const BALANCES_CHANGED_EVENT = "okkots:balances-changed";

export type FaucetResult =
  | { status: "granted"; txHash: Hex }
  | { status: "already-claimed" }
  | { status: "error"; error: string };

/** Asks the server to mint the one-time grant to the signed-in account. */
export async function requestFaucet(
  getAccessToken: () => Promise<string | undefined>,
  fetchImpl: typeof fetch = fetch,
): Promise<FaucetResult> {
  const token = await getAccessToken();
  if (!token) return { status: "error", error: "sign in first" };
  let res: Response;
  try {
    res = await fetchImpl("/api/faucet", { method: "POST", headers: { authorization: `Bearer ${token}` } });
  } catch {
    return { status: "error", error: "faucet failed: network error" };
  }
  const body = (await res.json().catch(() => ({}))) as { txHash?: Hex; error?: string };
  if (res.status === 200 && body.txHash) {
    window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT));
    return { status: "granted", txHash: body.txHash };
  }
  if (res.status === 409) return { status: "already-claimed" };
  return { status: "error", error: body.error ?? `faucet failed: HTTP ${res.status}` };
}
