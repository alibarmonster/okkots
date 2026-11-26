// F8 client ERC-7677 paymaster tests: verifies ClaimPage routes through
// wallet_sendCalls with /api/paymaster when sponsored=true and the wallet
// advertises paymasterService capabilities, falls back to eth_sendTransaction
// with an honest notice on plain EOA wallets, and reports unconfigured
// paymasters when sponsored=false.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  readGift: vi.fn(),
  useParams: vi.fn(),
  useSession: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useParams: mocks.useParams,
}));

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readGift: mocks.readGift };
});

vi.mock("../lib/session", async (orig) => {
  const actual = await orig<typeof import("../lib/session")>();
  return { ...actual, useSession: mocks.useSession };
});

import ClaimPage from "../app/claim/[giftId]/page";
import { GiftStatus, UnlockType, type Gift } from "../lib/escrow";
import { handleHash } from "../lib/voucher";

const ESCROW = `0x${"1".repeat(40)}` as `0x${string}`;
const GIFT_ID = `0x${"2".repeat(64)}` as `0x${string}`;
const RECIPIENT = `0x${"b".repeat(40)}` as `0x${string}`;

function giftFixture(): Gift {
  return {
    sender: `0x${"a".repeat(40)}`,
    token: `0x${"c".repeat(40)}`,
    amount: 10n ** 18n,
    costBasisUSD: 100_00000000n,
    priceUpdatedAt: 0n,
    unlockTimestamp: 0n,
    expiryTimestamp: 9_999_999_999n,
    unlockType: UnlockType.TIME,
    status: GiftStatus.PENDING,
    milestoneHash: `0x${"0".repeat(64)}`,
    handleHash: handleHash("twitch", "alice"),
    platform: "twitch",
    handle: "alice",
    cardTheme: "stonks",
    message: "gm",
  };
}

function stubClaimApi(sponsored: boolean) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      new Response(
        JSON.stringify({
          auth: {
            giftId: GIFT_ID,
            handleHash: handleHash("twitch", "alice"),
            recipient: RECIPIENT,
            deadline: "9999999999",
          },
          signature: `0x${"ab".repeat(64)}1b`,
          sponsored,
          mode: "dev",
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    ),
  );
}

beforeEach(() => {
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  mocks.useParams.mockReturnValue({ giftId: GIFT_ID });
  mocks.useSession.mockReturnValue({
    mode: "dev",
    ready: true,
    user: null,
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(async () => null),
  });
  mocks.readGift.mockResolvedValue(giftFixture());
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  delete process.env.NEXT_PUBLIC_CHAIN_ID;
});

describe("ClaimPage ERC-7677 sponsorship", () => {
  it("submits via wallet_sendCalls pointing at /api/paymaster when wallet supports paymasterService", async () => {
    stubClaimApi(true);
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_requestAccounts") return [RECIPIENT];
      if (method === "wallet_getCapabilities") {
        return { "0x14a34": { paymasterService: { supported: true } } };
      }
      if (method === "wallet_sendCalls") return { id: "0xbatch123" };
      throw new Error(`unexpected method ${method}`);
    });
    vi.stubGlobal("ethereum", { request });

    render(<ClaimPage />);
    await waitFor(() => expect(screen.getByText(/@alice/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Claim gift" }));

    expect(await screen.findByText(/gas sponsored via \/api\/paymaster/)).toBeTruthy();
    expect(screen.getByText(/Sent: 0xbatch123/)).toBeTruthy();
    const sendCalls = request.mock.calls.find(([a]) => (a as { method: string }).method === "wallet_sendCalls");
    expect(sendCalls).toBeDefined();
    const params = (sendCalls![0] as { params: Array<{ capabilities: { paymasterService: { url: string } } }> }).params[0];
    expect(params.capabilities.paymasterService.url).toMatch(/\/api\/paymaster$/);
  });

  it("falls back to eth_sendTransaction when sponsored=true but wallet lacks EIP-5792", async () => {
    stubClaimApi(true);
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_requestAccounts") return [RECIPIENT];
      if (method === "wallet_getCapabilities") throw new Error("Method not supported");
      if (method === "eth_sendTransaction") return "0xplaintx";
      throw new Error(`unexpected method ${method}`);
    });
    vi.stubGlobal("ethereum", { request });

    render(<ClaimPage />);
    await waitFor(() => expect(screen.getByText(/@alice/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Claim gift" }));

    expect(await screen.findByText(/lacks EIP-5792 paymasterService, sent plain transaction/)).toBeTruthy();
    expect(screen.getByText(/Sent: 0xplaintx/)).toBeTruthy();
  });

  it("sends plain transaction with no-paymaster notice when sponsored=false", async () => {
    stubClaimApi(false);
    const request = vi.fn(async ({ method }: { method: string }) => {
      if (method === "eth_requestAccounts") return [RECIPIENT];
      if (method === "eth_sendTransaction") return "0xplainonly";
      throw new Error(`unexpected method ${method}`);
    });
    vi.stubGlobal("ethereum", { request });

    render(<ClaimPage />);
    await waitFor(() => expect(screen.getByText(/@alice/)).toBeTruthy());
    fireEvent.click(screen.getByRole("button", { name: "Claim gift" }));

    expect(await screen.findByText(/gas not sponsored — no paymaster configured/)).toBeTruthy();
    expect(screen.getByText(/Sent: 0xplainonly/)).toBeTruthy();
  });
});
