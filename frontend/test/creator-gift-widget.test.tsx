import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { GiftRequest } from "../components/ui/gift-widget/gift-widget";

const captured: { props?: Record<string, unknown> } = {};
vi.mock("../components/ui/gift-widget/gift-widget", () => ({
  GiftWidget: (props: Record<string, unknown>) => {
    captured.props = props;
    return null;
  },
}));

const readStockBalance = vi.fn();
const sendGaslessGift = vi.fn();
vi.mock("../lib/swap", async (orig) => ({
  ...(await orig<typeof import("../lib/swap")>()),
  readStockBalance: (...a: unknown[]) => readStockBalance(...a),
  waitForTx: vi.fn(async () => {}),
}));
vi.mock("../lib/gasless-gift", () => ({ sendGaslessGift: (...a: unknown[]) => sendGaslessGift(...a) }));

import CreatorGiftWidget from "../components/CreatorGiftWidget";

const PAY = "0x00000000000000000000000000000000000000c1";
const STOCK = "0x00000000000000000000000000000000000000a1";
const WALLET = "0x00000000000000000000000000000000000000d0" as const;
const hash = `0x${"ab".repeat(32)}`;

const usdcReq = (amount: bigint): GiftRequest =>
  ({
    stock: { symbol: "AAPLt", name: "Apple", address: STOCK },
    pay: "usdc",
    amount,
    minStockOut: 1n,
    cardTheme: "classic",
    message: "hi",
    unlockType: 0,
    unlockAt: 0,
    milestoneSpec: undefined,
  }) as unknown as GiftRequest;

type OnGift = (r: GiftRequest) => Promise<{ txHash: string; confirmed: Promise<void> }>;
const onGift = () => captured.props!.onGift as OnGift;
const stocks = [{ symbol: "AAPLt", name: "Apple", address: STOCK as `0x${string}` }];

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_PAY_TOKEN_ADDRESS", PAY);
  vi.stubEnv("NEXT_PUBLIC_ESCROW_ADDRESS", "0x00000000000000000000000000000000000000e5");
  vi.stubEnv("NEXT_PUBLIC_CHAIN_ID", "84532");
  readStockBalance.mockReset();
  sendGaslessGift.mockReset();
  sendGaslessGift.mockResolvedValue(hash);
});
afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  delete (window as { ethereum?: unknown }).ethereum;
});

describe("CreatorGiftWidget payer", () => {
  it("account payer on an unwired deployment refuses to send instead of falling into depositGift", async () => {
    vi.stubEnv("NEXT_PUBLIC_PAY_TOKEN_ADDRESS", "");
    vi.stubEnv("NEXT_PUBLIC_ESCROW_ADDRESS", "");
    const connect = vi.fn();
    vi.stubGlobal("ethereum", { request: connect });
    const sign = vi.fn();
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={stocks} payer={{ kind: "account", wallet: WALLET, sign }} />);
    await expect(onGift()({ ...usdcReq(5_000_000n), pay: "stock" } as unknown as GiftRequest)).rejects.toThrow(
      "aren't wired",
    );
    expect(connect).not.toHaveBeenCalled();
    expect(sign).not.toHaveBeenCalled();
    expect(sendGaslessGift).not.toHaveBeenCalled();
  });

  it("account payer sends from the account wallet and hides the stock pay option", async () => {
    readStockBalance.mockResolvedValue(100_000_000n);
    const sign = vi.fn();
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={stocks} payer={{ kind: "account", wallet: WALLET, sign }} />);
    expect(captured.props!.stockEnabled).toBe(false);
    const out = await onGift()(usdcReq(5_000_000n));
    expect(out.txHash).toBe(hash);
    expect(sendGaslessGift.mock.calls[0][0].donor).toBe(WALLET);
    expect(sendGaslessGift.mock.calls[0][1]).toBe(sign);
  });

  it("account payer with too little USDC fails with the account message and never signs", async () => {
    readStockBalance.mockResolvedValue(1_000_000n);
    const sign = vi.fn();
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={stocks} payer={{ kind: "account", wallet: WALLET, sign }} />);
    await expect(onGift()(usdcReq(5_000_000n))).rejects.toThrow("Your account has $1.00 in test USDC, not enough for this gift.");
    expect(sign).not.toHaveBeenCalled();
    expect(sendGaslessGift).not.toHaveBeenCalled();
  });

  it("injected payer switches to Base Sepolia before signing", async () => {
    readStockBalance.mockResolvedValue(100_000_000n);
    const calls: string[] = [];
    const request = vi.fn(async ({ method }: { method: string }) => {
      calls.push(method);
      if (method === "eth_requestAccounts") return [WALLET];
      if (method === "eth_signTypedData_v4") return "0xsig";
      return null;
    });
    vi.stubGlobal("ethereum", { request });
    (window as { ethereum?: unknown }).ethereum = { request };
    sendGaslessGift.mockImplementation(async (_req: unknown, sign: (p: unknown) => Promise<string>) => {
      await sign({ primaryType: "Permit" });
      return hash;
    });
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={stocks} payer={{ kind: "injected" }} />);
    expect(captured.props!.stockEnabled).toBe(true);
    await onGift()(usdcReq(5_000_000n));
    expect(calls).toContain("eth_signTypedData_v4");
    expect(calls.indexOf("wallet_switchEthereumChain")).toBeGreaterThanOrEqual(0);
    expect(calls.indexOf("wallet_switchEthereumChain")).toBeLessThan(calls.indexOf("eth_signTypedData_v4"));
    expect(sendGaslessGift.mock.calls[0][0].donor).toBe(WALLET);
  });

  it("injected payer with too little USDC fails with the wallet message", async () => {
    readStockBalance.mockResolvedValue(2_500_000n);
    const request = vi.fn(async ({ method }: { method: string }) => (method === "eth_requestAccounts" ? [WALLET] : null));
    (window as { ethereum?: unknown }).ethereum = { request };
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={stocks} payer={{ kind: "injected" }} />);
    await expect(onGift()(usdcReq(5_000_000n))).rejects.toThrow(
      "This wallet has $2.50 mockUSDC, not enough for this gift. Sign in with email to get $50 of test USDC on your account.",
    );
    expect(sendGaslessGift).not.toHaveBeenCalled();
  });
});

describe("CreatorGiftWidget stock logos", () => {
  it("passes each mock stock its brand logo and drops the Mock prefix from the name", () => {
    const list = [
      { symbol: "AAPLt", name: "Apple · Test", address: STOCK as `0x${string}` },
      { symbol: "NVDAt", name: "Mock NVIDIA", address: "0x00000000000000000000000000000000000000a2" as const },
      { symbol: "CRMt", name: "Mock Salesforce", address: "0x00000000000000000000000000000000000000a3" as const },
    ];
    render(<CreatorGiftWidget platform="okkots" handle="alice" stocks={list} payer={{ kind: "injected" }} />);
    const given = captured.props!.stocks as { symbol: string; name: string; logo?: string }[];
    expect(given.map((s) => [s.symbol, s.name, s.logo])).toEqual([
      ["AAPLt", "Apple", "/logos/apple.svg"],
      ["NVDAt", "NVIDIA", "/logos/nvidia.svg"],
      ["CRMt", "Salesforce", "/logos/salesforce.svg"],
    ]);
  });
});
