import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const lookupCreator = vi.fn();
const useSession = vi.fn();
const readWishlist = vi.fn();
const readAccountBalances = vi.fn();

vi.mock("../lib/names", () => ({ lookupCreator: (...a: unknown[]) => lookupCreator(...a) }));
vi.mock("../lib/session", () => ({ useSession: () => useSession() }));
vi.mock("../lib/escrow", () => ({
  readWishlist: (...a: unknown[]) => readWishlist(...a),
  readFeedPrice: vi.fn(),
}));
vi.mock("../lib/balances", () => ({ readAccountBalances: (...a: unknown[]) => readAccountBalances(...a) }));
vi.mock("../components/TopGifters", () => ({
  default: (props: { handleHash: string }) => <div data-testid="top-gifters">{props.handleHash}</div>,
}));
vi.mock("../components/CreatorGiftWidget", () => ({
  default: (props: { payer: { kind: string } }) => <div data-testid="widget">{props.payer.kind}</div>,
}));

import CreatorGiftPage from "../components/CreatorGiftPage";

const WALLET = "0x00000000000000000000000000000000000000d0";
const profile = {
  username: "kai",
  owner: WALLET,
  displayName: "Kai",
  bio: "Streams tokenized stocks.",
  handleHash: `0x${"ab".repeat(32)}`,
};
const signedOut = { authenticated: false, user: null, login: vi.fn(), signTypedData: vi.fn() };

beforeEach(() => {
  lookupCreator.mockReset();
  readWishlist.mockReset();
  readAccountBalances.mockReset();
  useSession.mockReset();
  lookupCreator.mockResolvedValue(profile);
  readWishlist.mockResolvedValue(null);
  useSession.mockReturnValue(signedOut);
});
afterEach(() => {
  cleanup();
  delete (window as { ethereum?: unknown }).ethereum;
});

describe("CreatorGiftPage", () => {
  it("renders the registry profile", async () => {
    render(<CreatorGiftPage handle="kai" />);
    expect(screen.getByText("Looking up @kai…")).toBeDefined();
    expect(await screen.findByRole("heading", { level: 1, name: "Kai" })).toBeDefined();
    expect(screen.getByText("@kai")).toBeDefined();
    expect(screen.getByText("Streams tokenized stocks.")).toBeDefined();
    expect(readWishlist).toHaveBeenCalledWith(profile.handleHash);
  });

  it("renders the top-gifters leaderboard for a found creator", async () => {
    render(<CreatorGiftPage handle="kai" />);
    await screen.findByRole("heading", { level: 1, name: "Kai" });
    expect(screen.getByTestId("top-gifters").textContent).toBe(profile.handleHash);
  });

  it("shows not found with a create link for an unknown name", async () => {
    lookupCreator.mockResolvedValue(null);
    render(<CreatorGiftPage handle="ghost" />);
    expect(await screen.findByRole("heading", { level: 1, name: "@ghost is not registered on okkots" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Create @ghost" }).getAttribute("href")).toBe("/dashboard");
    expect(screen.queryByTestId("widget")).toBeNull();
    expect(screen.queryByTestId("top-gifters")).toBeNull();
  });

  it("lowercases the handle on the not-found page", async () => {
    lookupCreator.mockResolvedValue(null);
    render(<CreatorGiftPage handle="Ghost" />);
    expect(await screen.findByRole("heading", { level: 1, name: "@ghost is not registered on okkots" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Create @ghost" })).toBeDefined();
  });

  it("explains an invalid or reserved name instead of offering to create it", async () => {
    lookupCreator.mockResolvedValue(null);
    for (const handle of ["ab", "okkots"]) {
      const { unmount } = render(<CreatorGiftPage handle={handle} />);
      expect(await screen.findByRole("heading", { level: 1, name: "That username can't be registered" })).toBeDefined();
      expect(screen.getByText(handle === "ab" ? /3–20 characters/ : /is reserved/)).toBeDefined();
      expect(screen.queryByRole("link", { name: /^Create @/ })).toBeNull();
      unmount();
    }
  });

  it("signed out without a wallet shows the QR and both deep links", async () => {
    render(<CreatorGiftPage handle="kai" />);
    await screen.findByRole("heading", { level: 1, name: "Kai" });
    const page = `${window.location.origin}/kai`;
    await waitFor(() => expect(screen.getByTestId("wallet-qr")).toBeDefined());
    expect(screen.getByRole("link", { name: "Open in MetaMask" }).getAttribute("href")).toBe(
      "https://metamask.app.link/dapp/" + page.replace(/^https?:\/\//, ""),
    );
    expect(screen.getByRole("link", { name: "Open in Coinbase Wallet" }).getAttribute("href")).toBe(
      "https://go.cb-w.com/dapp?cb_url=" + encodeURIComponent(page),
    );
    expect(screen.getByText("Your wallet needs mockUSDC on Base Sepolia.")).toBeDefined();
    expect(screen.getByTestId("widget").textContent).toBe("injected");
    expect(screen.getByRole("button", { name: "Sign in with email" })).toBeDefined();
  });

  it("signed out with an injected wallet hides the QR", async () => {
    (window as { ethereum?: unknown }).ethereum = {};
    render(<CreatorGiftPage handle="kai" />);
    await screen.findByRole("heading", { level: 1, name: "Kai" });
    expect(screen.queryByTestId("wallet-qr")).toBeNull();
    expect(screen.queryByText("Pay from a wallet app")).toBeNull();
    expect(screen.getByTestId("widget").textContent).toBe("injected");
  });

  it("signed in pays from the account and shows its balance", async () => {
    useSession.mockReturnValue({
      authenticated: true,
      user: { wallet: WALLET },
      login: vi.fn(),
      signTypedData: vi.fn(),
    });
    readAccountBalances.mockResolvedValue({ usdc: 50_000_000n, stock: 0n });
    render(<CreatorGiftPage handle="kai" />);
    expect(await screen.findByText(/\$50\.00 test USDC/)).toBeDefined();
    expect(screen.getByText(/Paying from your okkots account/)).toBeDefined();
    expect(screen.getByTestId("widget").textContent).toBe("account");
    expect(screen.queryByTestId("wallet-qr")).toBeNull();
    expect(screen.queryByRole("button", { name: "Sign in with email" })).toBeNull();
  });

  it("shows setup while the wallet is still being created, never a dead sign-in button", async () => {
    useSession.mockReturnValue({ authenticated: true, user: null, login: vi.fn(), signTypedData: vi.fn() });
    render(<CreatorGiftPage handle="kai" />);
    expect(await screen.findByText("Setting up your account…")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in with email" })).toBeNull();
  });

  it("surfaces a lookup error", async () => {
    lookupCreator.mockRejectedValue(new Error("rpc down"));
    render(<CreatorGiftPage handle="kai" />);
    expect((await screen.findByRole("alert")).textContent).toContain("rpc down");
  });
});
