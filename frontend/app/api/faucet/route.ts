// POST /api/faucet: one-time 50 mockUSDC grant per account. The Privy
// custom-metadata flag is set BEFORE minting (so a retry cannot double
// mint). The flag is kept when the mint outcome is ambiguous (the send may
// still land) and cleared only on a definite failure: no hash was produced,
// or the receipt says reverted. An in-process guard covers
// concurrent calls that read the flag before either has written it.
import { encodeFunctionData, parseAbi, type Hex } from "viem";

import { getPayTokenAddress } from "../../../lib/chain";
import { withBuilderCode } from "../../../lib/escrow";
import { FAUCET_AMOUNT, FAUCET_FLAG } from "../../../lib/faucet";
import { setAccountMetadata, verifyAccount } from "../../../lib/server/privy-account";
import { requireRelayer } from "../../../lib/server/relayer";
import { relayFailureMessage } from "../../../lib/server/revert";

const mintAbi = parseAbi(["function mint(address to, uint256 amount)"]);
const ALREADY_SENT = "test USDC was already sent to this account";
const inFlight = new Set<string>();

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

export async function POST(request: Request): Promise<Response> {
  const account = await verifyAccount(request);
  if (account instanceof Response) return account;
  const { userId, wallet, customMetadata } = account;

  if (customMetadata[FAUCET_FLAG] === true) return json(409, { error: ALREADY_SENT });
  if (inFlight.has(userId)) return json(409, { error: ALREADY_SENT });
  inFlight.add(userId);
  try {
    const payToken = getPayTokenAddress();
    if (!payToken) return json(503, { error: "pay token not configured: set NEXT_PUBLIC_PAY_TOKEN_ADDRESS" });

    const relayer = await requireRelayer();
    if (relayer instanceof Response) return relayer;

    try {
      await setAccountMetadata(userId, { ...customMetadata, [FAUCET_FLAG]: true });
    } catch {
      return json(500, { error: "could not record the faucet claim, try again" });
    }

    let txHash: Hex | undefined;
    try {
      txHash = await relayer.send(
        withBuilderCode({
          to: payToken,
          data: encodeFunctionData({ abi: mintAbi, functionName: "mint", args: [wallet, FAUCET_AMOUNT] }),
        }),
      );
      await relayer.waitForSuccess(txHash);
      return json(200, { txHash, amount: FAUCET_AMOUNT.toString() });
    } catch (e) {
      // Clear the flag only when no mint can land: the send never produced a
      // hash, or the receipt says reverted. Otherwise the mint may still land.
      const definitelyFailed = txHash === undefined || (e instanceof Error && e.message === "transaction reverted");
      if (definitelyFailed) {
        const { [FAUCET_FLAG]: _claimed, ...rest } = customMetadata;
        await setAccountMetadata(userId, rest).catch(() => {
          console.error(`faucet: could not clear the ${FAUCET_FLAG} flag for ${userId}; reset it manually`);
        });
      } else {
        console.error(`faucet: mint outcome unknown for ${userId}; ${FAUCET_FLAG} flag kept`);
      }
      return json(500, { error: `faucet mint failed: ${relayFailureMessage(e)}` });
    }
  } finally {
    inFlight.delete(userId);
  }
}
