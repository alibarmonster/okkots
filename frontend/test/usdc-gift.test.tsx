// USDC pay on the gift form per the 2026-11-23 frontend task: the
// labelled disabled state, both routes' submit plumbing, the stale-quote
// gate, and a named message plus re-quote retry per failure kind. The
// wallet is a stubbed injected provider; the quote and balance reads are
// stubbed swap-lib calls so no chain is touched. The calldata helpers
// stay real, so every assertion decodes what the form actually sends.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, getFunctionSelector, parseAbi } from "viem";

import GiftForm from "../components/GiftForm";

const readFeedPrice = vi.hoisted(() => vi.fn());
const readDepositNonce = vi.hoisted(() => vi.fn());
const quoteUsdcToStock = vi.hoisted(() => vi.fn());
const readPermitMeta = vi.hoisted(() => vi.fn());
const readStockBalance = vi.hoisted(() => vi.fn());
const waitForTx = vi.hoisted(() => vi.fn());

vi.mock("../lib/escrow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/escrow")>()),
  readFeedPrice,
  readDepositNonce,
}));

vi.mock("../lib/swap", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/swap")>()),
  quoteUsdcToStock,
  readPermitMeta,
  readStockBalance,
  waitForTx,
}));

const ESCROW = `0x${"1".repeat(40)}`;
const STOCK = `0x${"a".repeat(40)}`;
const USDC = `0x${"3".repeat(40)}`;
const ROUTER = `0x${"4".repeat(40)}`;
const ACCOUNT = `0x${"b".repeat(40)}`;
const ZERO_BYTES32 = `0x${"0".repeat(64)}`;

/** Quoted stock for the fixture quote: 1 whole unit at 8 decimals. */
const QUOTED_OUT = 100_000_000n;

type RequestArgs = { method: string; params?: unknown[] };

let request: ReturnType<typeof vi.fn>;

/** Fresh-quote fixture; `ageSeconds` backdates it to force staleness. */
function quoteFixture(ageSeconds = 0) {
  return {
    amountOut: QUOTED_OUT,
    stockDecimals: 8,
    mock: true,
    fetchedAt: Date.now() - ageSeconds * 1000,
  };
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS = USDC;
  process.env.NEXT_PUBLIC_SWAP_ROUTER_ADDRESS = ROUTER;
  readDepositNonce.mockResolvedValue(0n);
  readPermitMeta.mockResolvedValue({ name: "Mock USDC", version: "1", nonce: 0n });
  quoteUsdcToStock.mockResolvedValue(quoteFixture());
  readStockBalance.mockResolvedValue(0n);
  waitForTx.mockResolvedValue(undefined);
  request = vi.fn(async (args: RequestArgs): Promise<unknown> => {
    if (args.method === "eth_requestAccounts") return [ACCOUNT];
    if (args.method === "eth_signTypedData_v4") return `0x${"cd".repeat(64)}1b`;
    return "0xdeadbeef";
  });
  vi.stubGlobal("ethereum", { request });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  for (const key of [
    "NEXT_PUBLIC_ESCROW_ADDRESS",
    "NEXT_PUBLIC_PAY_TOKEN_ADDRESS",
    "NEXT_PUBLIC_SWAP_ROUTER_ADDRESS",
    "NEXT_PUBLIC_QUOTER_ADDRESS",
    "NEXT_PUBLIC_MOCK_SWAP_RATE",
    "NEXT_PUBLIC_BUILDER_CODE",
  ]) {
    delete process.env[key];
  }
});

function chooseUsdc() {
  fireEvent.click(screen.getByLabelText("USDC"));
}

/** Fills a USDC gift and quotes it; the route radio is clicked first. */
function fillUsdcGift(route: "wallet" | "atomic" | "gasless", amount = "25") {
  fireEvent.change(screen.getByLabelText("Token"), { target: { value: STOCK } });
  fireEvent.change(screen.getByLabelText("Amount (USDC)"), { target: { value: amount } });
  fireEvent.change(screen.getByLabelText("Message"), { target: { value: "gm" } });
  const label = route === "wallet" ? "Swap, then gift" : route === "atomic" ? "One transaction" : "Gasless (permit)";
  fireEvent.click(screen.getByLabelText(label));
  fireEvent.click(screen.getByRole("button", { name: "Get quote" }));
}

function sentTransactions() {
  return request.mock.calls
    .filter(([args]) => (args as RequestArgs).method === "eth_sendTransaction")
    .map(([args]) => (args as RequestArgs).params![0] as { from: string; to: string; data: `0x${string}` });
}

const createWithSwapAbi = parseAbi([
  "function createGiftWithSwap((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256)) returns (bytes32 giftId)",
]);
const depositAbi = parseAbi([
  "function depositGift((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256)) returns (bytes32 giftId)",
]);
const approveAbi = parseAbi(["function approve(address spender, uint256 amount) returns (bool)"]);
const routerAbi = parseAbi([
  "function exactInputSingle((address,address,uint24,address,uint256,uint256,uint256,uint160)) payable returns (uint256 amountOut)",
]);

describe("GiftForm USDC pay", () => {
  it("keeps the USDC option off and names the missing env var", () => {
    delete process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS;
    render(<GiftForm platform="x" handle="streamer" />);
    const usdc = screen.getByLabelText("USDC") as HTMLInputElement;
    expect(usdc.disabled).toBe(true);
    expect(screen.getByText(/set NEXT_PUBLIC_PAY_TOKEN_ADDRESS/)).toBeTruthy();
  });

  it("also names the escrow var when the chain itself is unwired", () => {
    delete process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS;
    delete process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
    render(<GiftForm platform="x" handle="streamer" />);
    expect((screen.getByLabelText("USDC") as HTMLInputElement).disabled).toBe(true);
    expect(screen.getByText(/NEXT_PUBLIC_ESCROW_ADDRESS and NEXT_PUBLIC_PAY_TOKEN_ADDRESS/)).toBeTruthy();
  });

  it("disables submit while the quote is stale, and re-enables after a re-quote", async () => {
    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    quoteUsdcToStock.mockResolvedValue(quoteFixture(120));
    fillUsdcGift("atomic");
    await waitFor(() => expect(screen.getByText(/stale/)).toBeTruthy());
    expect((screen.getByRole("button", { name: "Send gift" }) as HTMLButtonElement).disabled).toBe(true);
    quoteUsdcToStock.mockResolvedValue(quoteFixture());
    fireEvent.click(screen.getByRole("button", { name: "Get quote" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Send gift" }) as HTMLButtonElement).disabled).toBe(false),
    );
  });

  it("encodes createGiftWithSwap with the contract's argument order on the atomic route", async () => {
    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("atomic");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    await waitFor(() => expect(sentTransactions().length).toBe(1));
    const tx = sentTransactions()[0];
    expect(tx.to.toLowerCase()).toBe(ESCROW);
    expect(tx.data.slice(0, 10)).toBe(
      getFunctionSelector(
        "createGiftWithSwap((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256))",
      ),
    );
    const decoded = decodeFunctionData({ abi: createWithSwapAbi, data: tx.data });
    expect(decoded.functionName).toBe("createGiftWithSwap");
    const [gift, swap] = decoded.args as unknown as unknown[][];
    // DepositParams order, read off the escrow: token, amount, platform,
    // handle, theme, message, unlock, expiry, unlockType, hash, maxCostBasis
    expect((gift[0] as string).toLowerCase()).toBe(STOCK);
    expect(gift.slice(1, 6)).toEqual([0n, "x", "streamer", "stonks", "gm"]);
    expect(gift[8]).toBe(0);
    expect(gift[9]).toBe(ZERO_BYTES32);
    expect(gift[10]).toBe(0n);
    const unlock = Number(gift[6]);
    expect(unlock).toBeGreaterThan(0);
    expect(gift[7]).toBe(BigInt(unlock) + 604800n);
    // SwapParams order: tokenIn, amountIn, minStockOut, fee, deadline
    expect((swap[0] as string).toLowerCase()).toBe(USDC);
    expect(swap.slice(1, 4)).toEqual([25_000_000n, 99_000_000n, 3000]);
    const deadline = Number(swap[4]);
    expect(deadline).toBeGreaterThan(Math.floor(Date.now() / 1000) + 60);
    expect(deadline).toBeLessThanOrEqual(Math.floor(Date.now() / 1000) + 120);
  });

  it("runs approve → swap → depositGift in order on the wallet route", async () => {
    // balance delta delivers the full quoted stock, above the 1% floor
    readStockBalance.mockResolvedValueOnce(0n).mockResolvedValueOnce(100_000_000n);
    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("wallet");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    await waitFor(() => expect(sentTransactions().length).toBe(3));
    const [approveTx, swapTx, depositTx] = sentTransactions();
    expect(approveTx.to.toLowerCase()).toBe(USDC);
    expect(swapTx.to.toLowerCase()).toBe(ROUTER);
    expect(depositTx.to.toLowerCase()).toBe(ESCROW);

    const approve = decodeFunctionData({ abi: approveAbi, data: approveTx.data });
    expect(approve.args).toEqual([ROUTER, 25_000_000n]);

    const swap = decodeFunctionData({ abi: routerAbi, data: swapTx.data });
    // ISwapRouter field order: tokenIn, tokenOut, fee, recipient,
    // deadline, amountIn, amountOutMinimum, sqrtPriceLimitX96
    const swapParams = swap.args![0] as unknown as unknown[];
    expect((swapParams[0] as string).toLowerCase()).toBe(USDC);
    expect((swapParams[1] as string).toLowerCase()).toBe(STOCK);
    expect((swapParams[3] as string).toLowerCase()).toBe(ACCOUNT);
    expect([swapParams[2], swapParams[5], swapParams[6], swapParams[7]]).toEqual([3000, 25_000_000n, 99_000_000n, 0n]);

    const deposit = decodeFunctionData({ abi: depositAbi, data: depositTx.data });
    // the gift is the stock actually received, measured by balance delta
    expect(deposit.args![0][1]).toBe(100_000_000n);
  });

  it("names a slippage revert and retries with a fresh quote", async () => {
    request = vi.fn(async (args: RequestArgs): Promise<unknown> => {
      if (args.method !== "eth_sendTransaction") return [ACCOUNT];
      const sent = request.mock.calls.filter(([a]) => (a as RequestArgs).method === "eth_sendTransaction");
      if (sent.length <= 1) throw new Error("execution reverted: SwapOutputTooLow(40000000, 99000000)");
      return "0xdeadbeef";
    });
    vi.stubGlobal("ethereum", { request });
    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("atomic");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    expect(await screen.findByText(/under your floor/)).toBeTruthy();
    expect(quoteUsdcToStock).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Retry with a fresh quote" }));
    await waitFor(() => expect(quoteUsdcToStock).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(sentTransactions().length).toBe(2));
    expect(screen.queryByText(/under your floor/)).toBeNull();
    expect(screen.getByText(/Sent: 0xdeadbeef/)).toBeTruthy();
  });

  it("names a wallet rejection instead of a generic failure", async () => {
    request = vi.fn(async (args: RequestArgs): Promise<unknown> => {
      if (args.method === "eth_sendTransaction") {
        throw Object.assign(new Error("User denied transaction signature."), { code: 4001 });
      }
      return [ACCOUNT];
    });
    vi.stubGlobal("ethereum", { request });
    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("atomic");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));
    expect(await screen.findByText(/wallet rejected the request/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Retry with a fresh quote" })).toBeTruthy();
  });

  it("signs permit + SwapGiftAuth and relays via POST /api/gift on the gasless route", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ txHash: "0xrelayed123" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("gasless");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));

    await waitFor(() => expect(screen.getByText(/Sent: 0xrelayed123/)).toBeTruthy());
    expect(sentTransactions()).toHaveLength(0);
    const sigCalls = request.mock.calls.filter(([a]) => (a as RequestArgs).method === "eth_signTypedData_v4");
    expect(sigCalls).toHaveLength(2);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/gift");
    const posted = JSON.parse(init.body as string) as { donor: string; swap: { amountIn: string } };
    expect(posted.donor.toLowerCase()).toBe(ACCOUNT);
    expect(posted.swap.amountIn).toBe("25000000");
  });

  it("surfaces the 503 relayer error honestly when gasless relay is unconfigured", async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ error: "gasless gift relayer not configured: set RELAYER_PK" }), {
        status: 503,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);

    render(<GiftForm platform="x" handle="streamer" />);
    chooseUsdc();
    fillUsdcGift("gasless");
    await waitFor(() => expect(screen.getByText(/Quoted 1 stock/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Send gift" }));

    expect(await screen.findByText(/set RELAYER_PK/)).toBeTruthy();
  });
});
