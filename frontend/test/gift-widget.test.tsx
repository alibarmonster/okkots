// GiftWidget behaviour: USDC converts to the stock automatically (no "get quote"
// step), the button names what the creator receives, the gift carries a slippage
// floor under the quote, and the widget turns into a step tracker that ends sent.
// Prices, quotes and the send are stubbed callbacks, so no chain is touched.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getFeaturedStocks } from "../lib/registry";
import { GiftWidget, type GiftRequest, type GiftStock } from "../components/ui/gift-widget/gift-widget";

const AAPL: GiftStock = { symbol: "AAPLc", name: "Apple", address: "0x1111111111111111111111111111111111111111" };
const NVDA: GiftStock = { symbol: "NVDAc", name: "NVIDIA", address: "0x2222222222222222222222222222222222222222" };

function setup(overrides: Partial<Parameters<typeof GiftWidget>[0]> = {}) {
  const getPrice = vi.fn(async () => ({ price: 200, updatedAt: Math.floor(Date.now() / 1000), decimals: 18 }));
  // $25 → 0.125 shares at $200
  const getQuote = vi.fn(async (_s: GiftStock, amountIn: bigint) => ({
    amountOut: (amountIn * 10n ** 18n) / 200_000_000n,
    stockDecimals: 18,
    mock: false,
    fetchedAt: Date.now(),
  }));
  const onGift = vi.fn(async (_req: GiftRequest) => ({ txHash: `0x${"ab".repeat(32)}` as `0x${string}`, confirmed: Promise.resolve() }));
  render(<GiftWidget recipient="alice" stocks={[AAPL, NVDA]} getPrice={getPrice} getQuote={getQuote} onGift={onGift} {...overrides} />);
  return { getPrice, getQuote, onGift };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("GiftWidget", () => {
  it("fetches the price once across rerenders when the stocks list is stable", async () => {
    const stocks = getFeaturedStocks({
      deployed: true,
      chainId: 84532,
      startBlock: 1,
      contracts: { stock: "0x132E7Db4957174270A4f6f3201cB5857B085970A" },
    });
    const getPrice = vi.fn(async () => ({ price: 200, updatedAt: Math.floor(Date.now() / 1000), decimals: 18 }));
    const ui = () => <GiftWidget recipient="alice" stocks={stocks} getPrice={getPrice} onGift={vi.fn()} />;
    const { rerender } = render(ui());
    for (let i = 0; i < 3; i++) {
      rerender(ui());
      await act(async () => {});
    }
    expect(getPrice).toHaveBeenCalledTimes(1);
  });

  it("waits for an amount, then converts USDC to the stock without a quote button", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { getQuote } = setup();
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDefined();

    fireEvent.change(screen.getByLabelText("You pay"), { target: { value: "25" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    expect(getQuote).toHaveBeenCalledWith(AAPL, 25_000_000n);
    expect(await screen.findByRole("button", { name: "Gift ≈ 0.125 AAPLc to @alice" })).toBeDefined();
    expect(screen.getByText("@alice receives")).toBeDefined();
  });

  it("sends the gift with a 1% slippage floor and tracks it to sent", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { onGift } = setup();
    fireEvent.change(screen.getByLabelText("You pay"), { target: { value: "25" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "gm" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });

    fireEvent.click(await screen.findByRole("button", { name: /^Gift ≈ / }));
    await screen.findByText("Gift sent!");

    const req = onGift.mock.calls[0][0];
    expect(req.pay).toBe("usdc");
    expect(req.amount).toBe(25_000_000n);
    expect(req.minStockOut).toBe((125_000_000_000_000_000n * 9_900n) / 10_000n);
    expect(req.cardTheme).toBe("stonks");
    expect(req.message).toBe("gm");
    expect(screen.getByRole("button", { name: "Gift again" })).toBeDefined();
  });

  it("names a failed send and offers a retry", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup({ onGift: vi.fn(async () => Promise.reject(new Error("user rejected"))) });
    fireEvent.change(screen.getByLabelText("You pay"), { target: { value: "10" } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    fireEvent.click(await screen.findByRole("button", { name: /^Gift ≈ / }));

    expect(await screen.findByText("user rejected")).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(screen.getByRole("button", { name: /^Gift ≈ / })).toBeDefined();
  });

  it("blocks a message over 280 bytes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup();
    fireEvent.change(screen.getByLabelText("You pay"), { target: { value: "5" } });
    fireEvent.change(screen.getByLabelText("Message"), { target: { value: "x".repeat(281) } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(screen.getByRole("button", { name: "Message is too long" }).hasAttribute("disabled")).toBe(true);
  });

  it("preselects the wishlist stock when it is offered, else the first stock", async () => {
    const listed = setup({ defaultStock: NVDA.address.toUpperCase().replace("0X", "0x") });
    await waitFor(() => expect(listed.getPrice).toHaveBeenCalledWith(NVDA));
    expect(listed.getPrice).not.toHaveBeenCalledWith(AAPL);
    cleanup();
    const unlisted = setup({ defaultStock: "0x3333333333333333333333333333333333333333" });
    await waitFor(() => expect(unlisted.getPrice).toHaveBeenCalledWith(AAPL));
    expect(unlisted.getPrice).not.toHaveBeenCalledWith(NVDA);
  });

  it("asks for a name when the custom theme is empty, and flags one over 32 bytes", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    setup();
    fireEvent.change(screen.getByLabelText("You pay"), { target: { value: "5" } });
    // Radix opens its menu on keydown (jsdom has no PointerEvent)
    fireEvent.keyDown(screen.getByRole("button", { name: /Card theme/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /Your meme/ }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(400);
    });
    expect(screen.getByRole("button", { name: "Name your theme" }).hasAttribute("disabled")).toBe(true);
    // 11 three-byte characters = 33 bytes but only 11 code units
    fireEvent.change(screen.getByLabelText("Custom theme"), { target: { value: "€".repeat(11) } });
    expect(screen.getByRole("button", { name: "Theme is too long" }).hasAttribute("disabled")).toBe(true);
    fireEvent.change(screen.getByLabelText("Custom theme"), { target: { value: "€".repeat(10) } });
    expect(screen.queryByRole("button", { name: "Theme is too long" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Name your theme" })).toBeNull();
  });

  it("stockEnabled=false leaves only USDC in the pay menu", () => {
    setup({ stockEnabled: false });
    expect(screen.getByRole("button", { name: /^You pay:/ }).hasAttribute("disabled")).toBe(true);
  });
});

