// USDC pay per the 2026-11-23 frontend task: the pure swap surface —
// `minOutFor` integer rounding, the mock-rate quote at the stock's own
// decimals, the env-gated quote sources, the typed revert classifier,
// and `createGiftWithSwap` calldata in the escrow's exact struct order
// (field order read off StonkGiftEscrow.sol, never guessed).
import { keccak256, stringToBytes, decodeFunctionData, getFunctionSelector, parseAbi } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { encodeCreateGiftWithSwap } from "../lib/escrow";
import { classifySwapFailure, minOutFor, mockQuote, quoteUsdcToStock } from "../lib/swap";
import type { Client } from "../lib/chain";

const ESCROW = `0x${"1".repeat(40)}` as `0x${string}`;
const STOCK = `0x${"a".repeat(40)}` as `0x${string}`;
const USDC = `0x${"3".repeat(40)}` as `0x${string}`;
const ZERO_BYTES32 = `0x${"0".repeat(64)}` as `0x${string}`;

beforeEach(() => {
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
});

afterEach(() => {
  vi.restoreAllMocks();
  for (const key of [
    "NEXT_PUBLIC_ESCROW_ADDRESS",
    "NEXT_PUBLIC_QUOTER_ADDRESS",
    "NEXT_PUBLIC_MOCK_SWAP_RATE",
  ]) {
    delete process.env[key];
  }
});

/** Escrow-registry answer for an approved 8-dec stock. */
const APPROVED_8 = {
  enabled: true,
  feedDecimals: 8n,
  feed: `0x${"f".repeat(40)}`,
  policyId: ZERO_BYTES32,
  decimals: 8n,
};

/** Read stub keyed by function name, so quote paths touch no network. */
function stubClient(answers: Record<string, unknown>): Client {
  return {
    readContract: vi.fn(async ({ functionName }: { functionName: string }) => answers[functionName]),
  } as unknown as Client;
}

describe("minOutFor", () => {
  it("cuts one percent off a quote", () => {
    expect(minOutFor(100_000_000n, 100)).toBe(99_000_000n);
  });

  it("floors, never rounds up", () => {
    // 999 × 0.99 = 989.01 → 989
    expect(minOutFor(999n, 100)).toBe(989n);
  });

  it("floors a dust quote all the way to zero", () => {
    expect(minOutFor(1n, 50)).toBe(0n);
  });

  it("returns the quote untouched at zero slippage", () => {
    expect(minOutFor(10n, 0)).toBe(10n);
  });
});

describe("mockQuote", () => {
  it("pays rate × 10^8 raw stock per 1e6 USDC in, at 8 decimals", () => {
    expect(mockQuote(1_000_000n, "1", 8)).toBe(100_000_000n);
    expect(mockQuote(1_000_000n, "2.5", 8)).toBe(250_000_000n);
  });

  it("scales by the stock's own decimals, matching the testnet mock router", () => {
    // DeployTestnet wires STOCK_PER_PAY = 1e12: 1 raw USDC → 1e12 raw stock
    expect(mockQuote(1_000_000n, "1", 18)).toBe(10n ** 18n);
  });

  it("keeps fractional inputs honest", () => {
    // 1_234_567 raw USDC in at rate 1 → 123_456_700 raw stock out
    expect(mockQuote(1_234_567n, "1", 8)).toBe(123_456_700n);
  });

  it("refuses a zero or malformed rate", () => {
    expect(() => mockQuote(1n, "0", 8)).toThrow(/positive/);
    expect(() => mockQuote(1n, "fast", 8)).toThrow();
  });
});

describe("quoteUsdcToStock", () => {
  it("quotes through QuoterV2 when configured", async () => {
    process.env.NEXT_PUBLIC_QUOTER_ADDRESS = `0x${"5".repeat(40)}`;
    const client = stubClient({ approvedToken: APPROVED_8, quoteExactInputSingle: 12345n });
    const q = await quoteUsdcToStock({ tokenIn: USDC, tokenOut: STOCK, amountIn: 1_000_000n }, client);
    expect(q.amountOut).toBe(12345n);
    expect(q.stockDecimals).toBe(8);
    expect(q.mock).toBe(false);
  });

  it("asks the quoter about the chosen stock, so each stock is priced on its own", async () => {
    const quoter = `0x${"5".repeat(40)}` as `0x${string}`;
    process.env.NEXT_PUBLIC_QUOTER_ADDRESS = quoter;
    process.env.NEXT_PUBLIC_MOCK_SWAP_RATE = "9"; // ignored once a quoter is set
    const client = stubClient({ approvedToken: APPROVED_8, quoteExactInputSingle: 7n });
    const q = await quoteUsdcToStock({ tokenIn: USDC, tokenOut: STOCK, amountIn: 5_000_000n }, client);
    expect(q).toMatchObject({ amountOut: 7n, mock: false });
    expect(client.readContract).toHaveBeenCalledWith(
      expect.objectContaining({
        address: quoter,
        functionName: "quoteExactInputSingle",
        args: [[USDC, STOCK, 5_000_000n, 3000, 0n]],
      }),
    );
  });

  it("falls back to the labelled mock rate at the stock's own decimals", async () => {
    process.env.NEXT_PUBLIC_MOCK_SWAP_RATE = "2.5";
    const client = stubClient({ approvedToken: APPROVED_8 });
    const q = await quoteUsdcToStock({ tokenIn: USDC, tokenOut: STOCK, amountIn: 2_000_000n }, client);
    expect(q.amountOut).toBe(500_000_000n); // 2 USD × 2.5 stock per USD
    expect(q.mock).toBe(true);
  });

  it("names both missing env vars when neither quote source is set", async () => {
    const client = stubClient({ approvedToken: APPROVED_8 });
    await expect(
      quoteUsdcToStock({ tokenIn: USDC, tokenOut: STOCK, amountIn: 1n }, client),
    ).rejects.toThrow("no swap quote source: set NEXT_PUBLIC_QUOTER_ADDRESS or NEXT_PUBLIC_MOCK_SWAP_RATE");
  });

  it("refuses to quote a stock the escrow has not approved", async () => {
    process.env.NEXT_PUBLIC_MOCK_SWAP_RATE = "1";
    const client = stubClient({
      approvedToken: { enabled: false, feedDecimals: 0n, feed: USDC, policyId: ZERO_BYTES32, decimals: 0n },
    });
    await expect(
      quoteUsdcToStock({ tokenIn: USDC, tokenOut: STOCK, amountIn: 1n }, client),
    ).rejects.toThrow(`token ${STOCK} is not approved on the escrow`);
  });
});

describe("classifySwapFailure", () => {
  const selectorOf = (signature: string) => keccak256(stringToBytes(signature)).slice(0, 10);

  it("reads the slippage revert off the error data selector", () => {
    const data = `${selectorOf("SwapOutputTooLow(uint256,uint256)")}${"0".repeat(128)}`;
    expect(classifySwapFailure({ message: "execution reverted", data })).toBe("slippage");
  });

  it("reads the priced router's TooLittleReceived selector as slippage", () => {
    const data = `${selectorOf("TooLittleReceived(uint256,uint256)")}${"0".repeat(128)}`;
    expect(classifySwapFailure({ message: "execution reverted", data })).toBe("slippage");
  });

  it("reads the deadline and pay-token reverts off their selectors", () => {
    const deadline = `${selectorOf("SwapDeadlineExpired()")}`;
    expect(classifySwapFailure({ message: "revert", data: deadline })).toBe("deadline");
    const payToken = `${selectorOf("PayTokenNotEnabled(address)")}${"0".repeat(64)}`;
    expect(classifySwapFailure({ message: "revert", data: payToken })).toBe("payToken");
  });

  it("recognises the names in plain revert messages too", () => {
    expect(classifySwapFailure(new Error("execution reverted: SwapDeadlineExpired()"))).toBe("deadline");
    expect(classifySwapFailure(new Error("execution reverted: TooLittleReceived()"))).toBe("slippage");
  });

  it("recognises wallet rejections by code and by message", () => {
    expect(classifySwapFailure({ code: 4001, message: "User denied transaction signature." })).toBe("rejected");
    expect(classifySwapFailure(new Error("User rejected the request"))).toBe("rejected");
  });

  it("returns undefined for an unknown failure, never a guess", () => {
    expect(classifySwapFailure(new Error("connection dropped"))).toBeUndefined();
  });
});

describe("encodeCreateGiftWithSwap", () => {
  // positional components so viem decodes plain arrays, asserted by index
  const createWithSwapAbi = parseAbi([
    "function createGiftWithSwap((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256)) returns (bytes32 giftId)",
  ]);

  it("encodes both structs in the escrow's exact field order", () => {
    const data = encodeCreateGiftWithSwap(
      {
        token: STOCK,
        amount: 0n,
        platform: "twitch",
        handle: "alice",
        cardTheme: "stonks",
        message: "gm",
        unlockTimestamp: 100n,
        expiryTimestamp: 605_800n,
        unlockType: 1,
        milestoneHash: ZERO_BYTES32,
        maxCostBasisUSD: 0n,
      },
      { tokenIn: USDC, amountIn: 25_000_000n, minStockOut: 99_000_000n, fee: 3000, deadline: 999n },
    );
    expect(data.slice(0, 10)).toBe(
      getFunctionSelector(
        "createGiftWithSwap((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256))",
      ),
    );
    const decoded = decodeFunctionData({ abi: createWithSwapAbi, data });
    expect(decoded.functionName).toBe("createGiftWithSwap");
    const [gift, swap] = decoded.args as unknown as unknown[][];
    expect((gift[0] as string).toLowerCase()).toBe(STOCK);
    expect(gift.slice(1)).toEqual([0n, "twitch", "alice", "stonks", "gm", 100n, 605_800n, 1, ZERO_BYTES32, 0n]);
    expect((swap[0] as string).toLowerCase()).toBe(USDC);
    expect(swap.slice(1)).toEqual([25_000_000n, 99_000_000n, 3000, 999n]);
  });
});
