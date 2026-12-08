// Gasless USDC gift: the donor signs an EIP-2612 Permit plus a SwapGiftAuth
// (any SignTypedData: the embedded wallet or an injected one) and /api/gift
// relays createGiftWithSwapPermit, so the donor never pays gas.
import type { Address, Hex } from "viem";

import { getChainId, getEscrowAddress } from "./chain";
import { readDepositNonce, type DepositParams, type SwapParams } from "./escrow";
import { PERMIT_TYPES, readPermitMeta } from "./swap";
import { typedDataPayload, type SignTypedData } from "./typed-data";
import { SWAP_GIFT_TYPES, eip712Domain, handleHash } from "./voucher";

export interface GaslessGiftRequest {
  donor: Address;
  deposit: DepositParams;
  swap: SwapParams;
}

export interface GaslessGiftDeps {
  escrow: Address;
  chainId: number;
  readPermitMeta: typeof readPermitMeta;
  readDepositNonce: typeof readDepositNonce;
  fetch: typeof fetch;
}

/**
 * Signs the permit, then SwapGiftAuth, and posts both to /api/gift.
 * @param req Donor plus the deposit and swap legs (amount 0 on the deposit).
 * @param sign Typed-data signer for `req.donor`.
 * @param deps Test overrides for chain reads and fetch.
 * @returns The relayed transaction hash.
 * @throws Error with the relay's message when it refuses.
 */
export async function sendGaslessGift(
  req: GaslessGiftRequest,
  sign: SignTypedData,
  deps: Partial<GaslessGiftDeps> = {},
): Promise<Hex> {
  const escrow = deps.escrow ?? getEscrowAddress();
  const chainId = deps.chainId ?? getChainId();
  const { donor, deposit, swap } = req;
  const [permitMeta, nonce] = await Promise.all([
    (deps.readPermitMeta ?? readPermitMeta)(swap.tokenIn, donor),
    (deps.readDepositNonce ?? readDepositNonce)(donor),
  ]);
  const deadline = swap.deadline;

  const permitSig = await sign(
    typedDataPayload({
      domain: { name: permitMeta.name, version: permitMeta.version, chainId, verifyingContract: swap.tokenIn },
      types: PERMIT_TYPES,
      primaryType: "Permit",
      message: { owner: donor, spender: escrow, value: swap.amountIn, nonce: permitMeta.nonce, deadline },
    }),
  );
  const giftSig = await sign(
    typedDataPayload({
      domain: eip712Domain(escrow, chainId),
      types: SWAP_GIFT_TYPES,
      primaryType: "SwapGiftAuth",
      message: {
        donor,
        stockToken: deposit.token,
        payToken: swap.tokenIn,
        payAmount: swap.amountIn,
        minStockOut: swap.minStockOut,
        handleHash: handleHash(deposit.platform, deposit.handle),
        platform: deposit.platform,
        handle: deposit.handle,
        cardTheme: deposit.cardTheme,
        message: deposit.message,
        unlockTimestamp: deposit.unlockTimestamp,
        expiryTimestamp: deposit.expiryTimestamp,
        unlockType: deposit.unlockType,
        milestoneHash: deposit.milestoneHash,
        nonce,
        deadline,
      },
    }),
  );

  const res = await (deps.fetch ?? fetch)("/api/gift", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      deposit: {
        ...deposit,
        amount: deposit.amount.toString(),
        unlockTimestamp: deposit.unlockTimestamp.toString(),
        expiryTimestamp: deposit.expiryTimestamp.toString(),
        maxCostBasisUSD: deposit.maxCostBasisUSD.toString(),
      },
      swap: {
        ...swap,
        amountIn: swap.amountIn.toString(),
        minStockOut: swap.minStockOut.toString(),
        deadline: swap.deadline.toString(),
      },
      donor,
      giftDeadline: deadline.toString(),
      permitDeadline: deadline.toString(),
      permitSig,
      giftSig,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { txHash?: Hex; error?: string };
  if (!res.ok || !body.txHash) throw new Error(body.error ?? `gasless gift relay failed: HTTP ${res.status}`);
  return body.txHash;
}
