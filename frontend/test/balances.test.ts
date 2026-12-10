import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/swap", async (orig) => ({
  ...(await orig<typeof import("../lib/swap")>()),
  readStockBalance: vi.fn(),
}));
vi.mock("../lib/escrow", async (orig) => ({
  ...(await orig<typeof import("../lib/escrow")>()),
  readFeedPrice: vi.fn(),
}));

import { readAccountBalances } from "../lib/balances";
import { readFeedPrice } from "../lib/escrow";
import { FEATURED_STOCKS } from "../lib/registry";
import { readStockBalance } from "../lib/swap";

const OWNER = `0x${"a".repeat(40)}` as const;
const USDC = `0x${"c".repeat(40)}` as const;
const ESCROW = `0x${"e".repeat(40)}` as const;

let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = {
    p: process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS,
    e: process.env.NEXT_PUBLIC_ESCROW_ADDRESS,
  };
  process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS = USDC;
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  vi.mocked(readStockBalance).mockReset();
  vi.mocked(readFeedPrice).mockReset();
});

afterEach(() => {
  if (saved.p === undefined) delete process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS;
  else process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS = saved.p;
  if (saved.e === undefined) delete process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  else process.env.NEXT_PUBLIC_ESCROW_ADDRESS = saved.e;
});

describe("readAccountBalances", () => {
  it("reads USDC and every featured stock, fetching feed prices only for non-zero holdings", async () => {
    const heldStock = FEATURED_STOCKS[4]; // COINc
    vi.mocked(readStockBalance).mockImplementation(async (token) => {
      if (token === USDC) return 40_000_000n;
      if (token === heldStock.address) return 33_500_000_000_000_000n;
      return 0n;
    });
    vi.mocked(readFeedPrice).mockResolvedValue({ price: 298.4, updatedAt: 1000, decimals: 18 });

    const res = await readAccountBalances(OWNER);

    expect(res.usdc).toBe(40_000_000n);
    expect(res.stock).toBe(0n);
    expect(res.stocks).toHaveLength(FEATURED_STOCKS.length);
    expect(readFeedPrice).toHaveBeenCalledTimes(1);
    expect(readFeedPrice).toHaveBeenCalledWith(heldStock.address, undefined);

    const coin = res.stocks!.find((s) => s.address === heldStock.address)!;
    expect(coin.balance).toBe(33_500_000_000_000_000n);
    expect(coin.decimals).toBe(18);
    expect(coin.price).toBe(29_840_000_000n);
  });

  it("leaves price undefined instead of inventing one when the feed read fails", async () => {
    const first = FEATURED_STOCKS[0];
    vi.mocked(readStockBalance).mockImplementation(async (token) => (token === first.address ? 500_000_000n : 0n));
    vi.mocked(readFeedPrice).mockRejectedValue(new Error("stale feed"));
    const fakeClient = { readContract: vi.fn(async () => 8) } as unknown as Parameters<typeof readAccountBalances>[1];

    const res = await readAccountBalances(OWNER, fakeClient);
    const holding = res.stocks!.find((s) => s.address === first.address)!;
    expect(holding.balance).toBe(500_000_000n);
    expect(holding.decimals).toBe(8);
    expect(holding.price).toBeUndefined();
  });
});
