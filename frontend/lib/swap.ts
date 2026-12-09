// USDC → stock pay wiring for the gift form: pre-swap quotes (Uniswap
// QuoterV2 when configured, else the labelled mock rate), the slippage
// floor both routes submit with, router/approve calldata, the balance
// read that sizes a wallet-side gift, and the typed revert classifier
// that gives each pay failure its own message. No React here — the form
// owns the state; no quote here is ever silent about its source.
import { encodeFunctionData, keccak256, parseAbi, parseUnits, stringToBytes } from "viem";

import { type Address, type Client, getMockSwapRate, getPublicClient, getQuoterAddress } from "./chain";
import { readTokenDecimals } from "./escrow";

/** Uniswap v3 pool fee tier both routes trade; the AAPLc/USDC pool is 0.3%. */
export const DEFAULT_POOL_FEE = 3000;
/** Quote age past which the form refuses to submit, in seconds. */
export const QUOTE_STALE_AFTER_SECONDS = 30;
/** Swap deadline both routes allow, in seconds from submission. */
export const SWAP_DEADLINE_SECONDS = 120;
/** Raw 6-dec USDC units per whole dollar. */
const USDC_UNITS_PER_DOLLAR = 1_000_000n;

const quoterAbi = parseAbi([
  "function quoteExactInputSingle((address,address,uint256,uint24,uint160)) returns (uint256)",
]);

const erc20Abi = parseAbi([
  "function approve(address,uint256) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
]);

const permitAbi = parseAbi([
  "function nonces(address owner) view returns (uint256)",
  "function eip712Domain() view returns (bytes1 fields, string name, string version, uint256 chainId, address verifyingContract, bytes32 salt, uint256[] extensions)",
  "function name() view returns (string)",
  "function version() view returns (string)",
]);

export const PERMIT_TYPES = {
  Permit: [
    { name: "owner", type: "address" },
    { name: "spender", type: "address" },
    { name: "value", type: "uint256" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export interface PermitMeta {
  name: string;
  version: string;
  nonce: bigint;
}

/**
 * Reads EIP-2612 domain metadata and current nonce for `owner` on `token`.
 * Prefers ERC-5267 `eip712Domain()`, falling back to `name()` + `version()`
 * (for Circle's FiatTokenV2_2 USDC) and `"1"` when `version()` is absent.
 */
export async function readPermitMeta(
  token: Address,
  owner: Address,
  client: Client = getPublicClient(),
): Promise<PermitMeta> {
  const nonce = (await client.readContract({
    address: token,
    abi: permitAbi,
    functionName: "nonces",
    args: [owner],
  })) as bigint;
  try {
    const domain = (await client.readContract({
      address: token,
      abi: permitAbi,
      functionName: "eip712Domain",
    })) as unknown as [string, string, string];
    return { name: domain[1], version: domain[2], nonce };
  } catch {
    const name = (await client.readContract({
      address: token,
      abi: permitAbi,
      functionName: "name",
    })) as string;
    let version = "1";
    try {
      version = (await client.readContract({
        address: token,
        abi: permitAbi,
        functionName: "version",
      })) as string;
    } catch {
      // plain EIP-2612 tokens without version() default to "1"
    }
    return { name, version, nonce };
  }
}

const routerAbi = parseAbi([
  "function exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160)) payable returns (uint256)",
]);

/** A priced USDC → stock swap: raw stock out, the stock's decimals, the quote's source, and when it was fetched. */
export interface SwapQuote {
  amountOut: bigint;
  stockDecimals: number;
  /** True when the number came from NEXT_PUBLIC_MOCK_SWAP_RATE, not a pool. */
  mock: boolean;
  /** Fetch time in ms, driving the 30-second staleness gate. */
  fetchedAt: number;
}

/** One `quoteUsdcToStock` request; `fee` defaults to the traded tier. */
export interface QuoteRequest {
  tokenIn: Address;
  tokenOut: Address;
  amountIn: bigint;
  fee?: number;
}

/**
 * Quotes raw `tokenIn` (USDC) into raw `tokenOut` stock units.
 * Live through Uniswap `QuoterV2` when NEXT_PUBLIC_QUOTER_ADDRESS is set;
 * otherwise the mock rate from NEXT_PUBLIC_MOCK_SWAP_RATE — stock units
 * per whole USD, output scaled by the stock's own decimals, so 1e6 USDC
 * in quotes rate × 10^8 raw stock out for an 8-dec stock. Mock quotes are
 * flagged `mock` so the form labels them.
 * @param request Token pair, raw amount, optional fee tier.
 * @param client Optional viem client override, for tests.
 * @throws Error naming the missing env var when neither source is
 *         configured, and when the escrow registry has no such approved stock.
 */
export async function quoteUsdcToStock(
  { tokenIn, tokenOut, amountIn, fee = DEFAULT_POOL_FEE }: QuoteRequest,
  client: Client = getPublicClient(),
): Promise<SwapQuote> {
  const stockDecimals = await readTokenDecimals(tokenOut, client);
  const quoter = getQuoterAddress();
  if (quoter) {
    const amountOut = (await client.readContract({
      address: quoter,
      abi: quoterAbi,
      functionName: "quoteExactInputSingle",
      args: [[tokenIn, tokenOut, amountIn, fee, 0n]],
    })) as bigint;
    return { amountOut, stockDecimals, mock: false, fetchedAt: Date.now() };
  }
  const rate = getMockSwapRate();
  if (!rate) {
    throw new Error("no swap quote source: set NEXT_PUBLIC_QUOTER_ADDRESS or NEXT_PUBLIC_MOCK_SWAP_RATE");
  }
  return { amountOut: mockQuote(amountIn, rate, stockDecimals), stockDecimals, mock: true, fetchedAt: Date.now() };
}

/**
 * Mock-rate quote, integer math all the way: `rate` stock units per whole
 * USD, `amountIn` in raw 6-dec USDC, output in the stock's raw units.
 * @throws Error when `rate` is not a positive decimal number.
 */
export function mockQuote(amountIn: bigint, rate: string, stockDecimals: number): bigint {
  const units = parseUnits(rate, 18);
  if (units <= 0n) throw new Error(`NEXT_PUBLIC_MOCK_SWAP_RATE must be a positive rate, got "${rate}"`);
  return amountIn * units * 10n ** BigInt(stockDecimals) / (10n ** 18n * USDC_UNITS_PER_DOLLAR);
}

/**
 * Slippage floor: the least stock a route may deliver for a quote, in
 * raw units, floored. A dust quote can floor to zero; callers clamp to
 * one unit so the escrow's `MinStockOutZero` never fires.
 * @param quoted Raw quoted stock units.
 * @param slippageBps Tolerance in basis points, 0..10000.
 */
export function minOutFor(quoted: bigint, slippageBps: number): bigint {
  return quoted * BigInt(10_000 - slippageBps) / 10_000n;
}

/** One exact-input single-hop swap request, in ISwapRouter's field order. */
export interface ExactInputSingleCall {
  tokenIn: Address;
  tokenOut: Address;
  fee: number;
  recipient: Address;
  deadline: bigint;
  amountIn: bigint;
  amountOutMinimum: bigint;
}

/**
 * Encodes the Uniswap v3 `exactInputSingle` call the wallet route sends,
 * field order mirroring the escrow's ISwapRouter slice.
 * @param c Swap request; `sqrtPriceLimitX96` is always zero.
 */
export function encodeExactInputSingle(c: ExactInputSingleCall): `0x${string}` {
  return encodeFunctionData({
    abi: routerAbi,
    functionName: "exactInputSingle",
    args: [[c.tokenIn, c.tokenOut, c.fee, c.recipient, c.deadline, c.amountIn, c.amountOutMinimum, 0n]],
  });
}

/**
 * Encodes the ERC20 `approve` that lets the router pull the pay token.
 * @param spender Swap router address.
 * @param amount Raw pay-token units to allow.
 */
export function encodeApprove(spender: Address, amount: bigint): `0x${string}` {
  return encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
}

/**
 * Reads one address's raw stock balance, for the wallet route's
 * received-by-delta measurement. Call it after the swap is mined.
 * @param token Stock token address.
 * @param owner Address whose balance is read.
 * @param client Optional viem client override, for tests.
 */
export async function readStockBalance(token: Address, owner: Address, client: Client = getPublicClient()): Promise<bigint> {
  return (await client.readContract({
    address: token,
    abi: erc20Abi,
    functionName: "balanceOf",
    args: [owner],
  })) as bigint;
}

/**
 * Waits until a wallet-submitted transaction is mined, so the balance
 * read after a swap settles against post-swap state.
 * @param hash Transaction hash from the injected wallet.
 */
export async function waitForTx(hash: `0x${string}`): Promise<void> {
  await getPublicClient().waitForTransactionReceipt({ hash });
}

/** Why a USDC pay failed; each kind gets its own message and retry. */
export type SwapFailureKind = "slippage" | "deadline" | "payToken" | "rejected";

/** The message per failure kind; the retry always re-quotes first. */
export const SWAP_FAILURE_MESSAGES: Record<SwapFailureKind, string> = {
  slippage: "the swap came back under your floor — the price moved while you confirmed. Retry re-quotes and resubmits.",
  deadline: "the swap deadline passed before the transaction mined. Retry re-quotes and resubmits.",
  payToken: "the escrow no longer accepts this pay token (PayTokenNotEnabled); an owner must re-enable it. Retry re-quotes and resubmits.",
  rejected: "the wallet rejected the request; nothing was sent. Retry re-quotes and resubmits.",
};

/** Typed revert selectors, matched against the error's `data`. */
const FAILURE_SELECTORS = {
  slippage: "SwapOutputTooLow(uint256,uint256)",
  deadline: "SwapDeadlineExpired()",
  payToken: "PayTokenNotEnabled(address)",
} as const;

/** The priced mock router's own slippage revert; the escrow's `SwapOutputTooLow` normally wins first. */
const ROUTER_SLIPPAGE_SIGNATURE = "TooLittleReceived(uint256,uint256)";

function selectorOf(signature: string) {
  return keccak256(stringToBytes(signature)).slice(0, 10);
}

/**
 * Classifies a pay-route failure by its revert selector or the wallet's
 * own words. Wallet rejections win first: code 4001 is unambiguous.
 * @param e Whatever the injected wallet or the chain read threw.
 * @returns The failure kind, or undefined when nothing matches — the
 *          caller then shows the raw error, never a generic "failed".
 */
export function classifySwapFailure(e: unknown): SwapFailureKind | undefined {
  const message = e instanceof Error ? e.message : String(e);
  const data = typeof (e as { data?: unknown }).data === "string" ? (e as { data: string }).data : "";
  if ((e as { code?: number }).code === 4001 || /user (denied|rejected)/i.test(message)) return "rejected";
  if (data.startsWith(selectorOf(FAILURE_SELECTORS.slippage)) ||
    data.startsWith(selectorOf(ROUTER_SLIPPAGE_SIGNATURE)) || /SwapOutputTooLow|TooLittleReceived/i.test(message)) {
    return "slippage";
  }
  if (data.startsWith(selectorOf(FAILURE_SELECTORS.deadline)) || /SwapDeadlineExpired/i.test(message)) return "deadline";
  if (data.startsWith(selectorOf(FAILURE_SELECTORS.payToken)) || /PayTokenNotEnabled/i.test(message)) return "payToken";
  return undefined;
}
