// Gasless USDC gift relayer (F10): verifies the donor's EIP-712
// SwapGiftAuth signature against the escrow's live depositNonce[donor],
// then submits `createGiftWithSwapPermit` from RELAYER_PK with the
// optional Builder Code suffix. Funds move atomically from the donor's
// EIP-2612 permit to Uniswap to the escrow — the relayer never holds USDC.
import { createWalletClient, defineChain, http, recoverAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { type Address, findEscrowAddress, getChainId } from "../../../lib/chain";
import {
  encodeCreateGiftWithSwapPermit,
  readDepositNonce,
  withBuilderCode,
  type DepositParams,
  type SwapParams,
} from "../../../lib/escrow";
import { eip712Domain, handleHash, swapGiftVoucherDigest } from "../../../lib/voucher";

interface RelayDepositBody {
  token?: string;
  amount?: string;
  platform?: string;
  handle?: string;
  cardTheme?: string;
  message?: string;
  unlockTimestamp?: string;
  expiryTimestamp?: string;
  unlockType?: number;
  milestoneHash?: string;
  maxCostBasisUSD?: string;
}

interface RelaySwapBody {
  tokenIn?: string;
  amountIn?: string;
  minStockOut?: string;
  fee?: number;
  deadline?: string;
}

interface GiftRelayBody {
  deposit?: RelayDepositBody;
  swap?: RelaySwapBody;
  donor?: string;
  giftDeadline?: string;
  permitDeadline?: string;
  permitSig?: string;
  giftSig?: string;
}

const SIG_REGEX = /^0x[0-9a-fA-F]{130}$/;
const ADDR_REGEX = /^0x[0-9a-fA-F]{40}$/;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/**
 * POST /api/gift — relays one gasless USDC permit gift to `StonkGiftEscrow.createGiftWithSwapPermit`.
 */
export async function POST(request: Request): Promise<Response> {
  let body: GiftRelayBody;
  try {
    body = (await request.json()) as GiftRelayBody;
  } catch {
    return json(400, { error: "invalid JSON body" });
  }

  const { deposit: rawDeposit, swap: rawSwap, donor, giftDeadline: rawGiftDeadline, permitDeadline: rawPermitDeadline, permitSig, giftSig } = body;
  if (
    !rawDeposit ||
    !rawSwap ||
    !donor ||
    !rawGiftDeadline ||
    !rawPermitDeadline ||
    !permitSig ||
    !giftSig ||
    !rawDeposit.token ||
    rawDeposit.platform === undefined ||
    rawDeposit.handle === undefined ||
    rawDeposit.cardTheme === undefined ||
    rawDeposit.message === undefined ||
    rawDeposit.unlockTimestamp === undefined ||
    rawDeposit.expiryTimestamp === undefined ||
    rawDeposit.unlockType === undefined ||
    !rawDeposit.milestoneHash ||
    !rawSwap.tokenIn ||
    !rawSwap.amountIn ||
    !rawSwap.minStockOut ||
    rawSwap.fee === undefined ||
    !rawSwap.deadline
  ) {
    return json(400, { error: "deposit, swap, donor, deadlines and signatures are required" });
  }

  if (!ADDR_REGEX.test(donor) || !ADDR_REGEX.test(rawDeposit.token) || !ADDR_REGEX.test(rawSwap.tokenIn)) {
    return json(400, { error: "invalid address in gasless gift payload" });
  }
  if (!SIG_REGEX.test(permitSig) || !SIG_REGEX.test(giftSig)) {
    return json(400, { error: "permitSig and giftSig must be 65-byte hex signatures" });
  }

  let deposit: DepositParams;
  let swap: SwapParams;
  let giftDeadline: bigint;
  let permitDeadline: bigint;
  try {
    deposit = {
      token: rawDeposit.token as Address,
      amount: BigInt(rawDeposit.amount ?? "0"),
      platform: rawDeposit.platform,
      handle: rawDeposit.handle,
      cardTheme: rawDeposit.cardTheme,
      message: rawDeposit.message,
      unlockTimestamp: BigInt(rawDeposit.unlockTimestamp),
      expiryTimestamp: BigInt(rawDeposit.expiryTimestamp),
      unlockType: Number(rawDeposit.unlockType),
      milestoneHash: rawDeposit.milestoneHash as `0x${string}`,
      maxCostBasisUSD: BigInt(rawDeposit.maxCostBasisUSD ?? "0"),
    };
    swap = {
      tokenIn: rawSwap.tokenIn as Address,
      amountIn: BigInt(rawSwap.amountIn),
      minStockOut: BigInt(rawSwap.minStockOut),
      fee: Number(rawSwap.fee),
      deadline: BigInt(rawSwap.deadline),
    };
    giftDeadline = BigInt(rawGiftDeadline);
    permitDeadline = BigInt(rawPermitDeadline);
  } catch {
    return json(400, { error: "malformed integer field in gasless gift payload" });
  }

  const relayerPk = process.env.RELAYER_PK as `0x${string}` | undefined;
  if (!relayerPk) {
    return json(503, { error: "gasless gift relayer not configured: set RELAYER_PK" });
  }
  const escrow = findEscrowAddress();
  if (!escrow) {
    return json(503, { error: "escrow address not configured: set NEXT_PUBLIC_ESCROW_ADDRESS" });
  }

  const chainId = getChainId();
  const donorAddress = donor as Address;
  const computedHandleHash = handleHash(deposit.platform, deposit.handle);

  try {
    const nonce = await readDepositNonce(donorAddress);
    const digest = swapGiftVoucherDigest(
      {
        donor: donorAddress,
        stockToken: deposit.token,
        payToken: swap.tokenIn,
        payAmount: swap.amountIn,
        minStockOut: swap.minStockOut,
        handleHash: computedHandleHash,
        platform: deposit.platform,
        handle: deposit.handle,
        cardTheme: deposit.cardTheme,
        message: deposit.message,
        unlockTimestamp: deposit.unlockTimestamp,
        expiryTimestamp: deposit.expiryTimestamp,
        unlockType: deposit.unlockType,
        milestoneHash: deposit.milestoneHash,
        nonce,
        deadline: giftDeadline,
      },
      eip712Domain(escrow, chainId),
    );
    const recovered = await recoverAddress({ hash: digest, signature: giftSig as `0x${string}` });
    if (recovered.toLowerCase() !== donorAddress.toLowerCase()) {
      return json(403, { error: "donor signature does not match gift parameters" });
    }
  } catch {
    return json(403, { error: "donor signature does not match gift parameters" });
  }

  try {
    const account = privateKeyToAccount(relayerPk);
    const rpc = process.env.NEXT_PUBLIC_RPC_URL || (chainId === 84532 ? "https://sepolia.base.org" : "https://mainnet.base.org");
    const relayChain = defineChain({
      id: chainId,
      name: `base-${chainId}`,
      nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
      rpcUrls: { default: { http: [rpc] } },
    });
    const wallet = createWalletClient({
      account,
      chain: relayChain,
      transport: http(rpc),
    });
    const calldata = encodeCreateGiftWithSwapPermit(
      deposit,
      swap,
      donorAddress,
      giftDeadline,
      permitDeadline,
      permitSig as `0x${string}`,
      giftSig as `0x${string}`,
    );
    const tx = withBuilderCode({ to: escrow, data: calldata });
    const txHash = await wallet.sendTransaction({
      account,
      chain: relayChain,
      to: tx.to,
      data: tx.data,
    });
    return json(200, { txHash, donor: donorAddress, relayer: account.address });
  } catch (e) {
    return json(500, { error: `gasless gift relay failed: ${errorMessage(e)}` });
  }
}
