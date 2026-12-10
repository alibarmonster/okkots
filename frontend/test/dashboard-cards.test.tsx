// Studio cards: onboarding (register), profile (SetProfile), wallet (faucet +
// balances) and wishlist. Chain reads and fetch are stubbed; nothing is sent.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/names", async (orig) => {
  const actual = await orig<typeof import("../lib/names")>();
  return { ...actual, readNamesNonce: vi.fn(async () => 7n), lookupCreator: vi.fn() };
});
vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readWishlist: vi.fn(async () => null) };
});
vi.mock("../lib/balances", () => ({ readAccountBalances: vi.fn() }));

import { OnboardingCard } from "../components/dashboard/OnboardingCard";
import { ProfileCard } from "../components/dashboard/ProfileCard";
import { WalletCard } from "../components/dashboard/WalletCard";
import { WishlistCard } from "../components/dashboard/WishlistCard";
import { readAccountBalances } from "../lib/balances";
import { BALANCES_CHANGED_EVENT } from "../lib/faucet";
import { readWishlist } from "../lib/escrow";
import { lookupCreator } from "../lib/names";
import type { Session } from "../lib/session";

const W = `0x${"a".repeat(40)}` as const;
const NAMES = `0x${"b".repeat(40)}`;

function makeSession(over: Partial<Session> = {}): Session {
  return {
    mode: "privy",
    ready: true,
    authenticated: true,
    user: { wallet: W },
    usernameReady: true,
    login: vi.fn(),
    logout: vi.fn(),
    getAccessToken: vi.fn(async () => "tok"),
    signTypedData: vi.fn(async () => `0x${"1".repeat(130)}` as const),
    refreshUsername: vi.fn(async () => {}),
    ...over,
  } as Session;
}

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const fetchMock = vi.fn();
let saved: Record<string, string | undefined>;

beforeEach(() => {
  saved = { n: process.env.NEXT_PUBLIC_NAMES_ADDRESS, c: process.env.NEXT_PUBLIC_CHAIN_ID };
  process.env.NEXT_PUBLIC_NAMES_ADDRESS = NAMES;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.mocked(readAccountBalances).mockReset();
  vi.mocked(lookupCreator).mockReset();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  if (saved.n === undefined) delete process.env.NEXT_PUBLIC_NAMES_ADDRESS;
  else process.env.NEXT_PUBLIC_NAMES_ADDRESS = saved.n;
  if (saved.c === undefined) delete process.env.NEXT_PUBLIC_CHAIN_ID;
  else process.env.NEXT_PUBLIC_CHAIN_ID = saved.c;
});

function fillOnboarding(name: string) {
  fireEvent.change(screen.getByLabelText("Username"), { target: { value: name } });
  fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Kaito" } });
  fireEvent.change(screen.getByLabelText("Bio"), { target: { value: "hi" } });
  fireEvent.click(screen.getByRole("button", { name: "Create my page" }));
}

describe("OnboardingCard", () => {
  it("registers '@Kaito' as kaito", async () => {
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    const session = makeSession();
    const order: string[] = [];
    vi.mocked(session.refreshUsername).mockImplementation(async () => {
      order.push("refresh");
    });
    const onRegistered = vi.fn(() => order.push("registered"));
    render(<OnboardingCard session={session} onRegistered={onRegistered} />);
    fillOnboarding("@Kaito");
    await waitFor(() => expect(onRegistered).toHaveBeenCalledWith("kaito"));
    const payload = vi.mocked(session.signTypedData).mock.calls[0][0] as any;
    expect(payload.primaryType).toBe("Register");
    expect(payload.message.name).toBe("kaito");
    expect(payload.message.owner).toBe(W);
    expect(payload.message.nonce).toBe("7");
    expect(payload.domain.chainId).toBe(84532);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/register");
    expect(init.headers.authorization).toBe("Bearer tok");
    const sent = JSON.parse(init.body);
    expect(sent).toMatchObject({ name: "kaito", displayName: "Kaito", bio: "hi" });
    expect(sent.deadline).toBe(String(payload.message.deadline));
    expect(order).toEqual(["refresh", "registered"]);
  });

  it("blocks 'ab' before signing", async () => {
    const session = makeSession();
    render(<OnboardingCard session={session} onRegistered={vi.fn()} />);
    fillOnboarding("ab");
    expect((await screen.findByRole("alert")).textContent).toMatch(/3.20 characters/);
    expect(session.signTypedData).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("shows the server's 409 message", async () => {
    fetchMock.mockResolvedValue(reply(409, { error: "that username is taken" }));
    const onRegistered = vi.fn();
    render(<OnboardingCard session={makeSession()} onRegistered={onRegistered} />);
    fillOnboarding("kaito");
    expect((await screen.findByRole("alert")).textContent).toBe("that username is taken");
    expect(onRegistered).not.toHaveBeenCalled();
  });

  it("shows a setting-up notice while the wallet is still being created", () => {
    render(<OnboardingCard session={makeSession({ user: null })} onRegistered={vi.fn()} />);
    expect(screen.getByText("Setting up your account…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Create my page" })).toBeNull();
  });
});

describe("ProfileCard", () => {
  it("saves the profile through /api/profile with a SetProfile signature", async () => {
    vi.mocked(lookupCreator).mockResolvedValue({
      username: "kaito",
      owner: W,
      displayName: "Kaito",
      bio: "old",
      handleHash: `0x${"0".repeat(64)}`,
    });
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    const session = makeSession();
    render(<ProfileCard session={session} username="kaito" />);
    await waitFor(() => expect((screen.getByLabelText("Bio") as HTMLInputElement).value).toBe("old"));
    fireEvent.change(screen.getByLabelText("Bio"), { target: { value: "new bio" } });
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByText("Profile saved")).toBeTruthy();
    const payload = vi.mocked(session.signTypedData).mock.calls[0][0] as any;
    expect(payload.primaryType).toBe("SetProfile");
    expect(payload.message).toMatchObject({ name: "kaito", displayName: "Kaito", bio: "new bio", nonce: "7" });
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/profile");
    expect(init.headers.authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toMatchObject({ displayName: "Kaito", bio: "new bio" });
    expect(screen.getByRole("link", { name: /Open gift page/ }).getAttribute("href")).toBe("/kaito");
    expect(screen.getByRole("button", { name: /Copy gift link/ })).toBeTruthy();
  });
});

describe("ProfileCard loading", () => {
  const creator = {
    username: "kaito",
    owner: W,
    displayName: "Kaito",
    bio: "old",
    handleHash: `0x${"0".repeat(64)}` as const,
  };

  it("disables Save while loading and enables it once loaded", async () => {
    let resolve!: (v: typeof creator) => void;
    vi.mocked(lookupCreator).mockReturnValue(new Promise((r) => (resolve = r)));
    render(<ProfileCard session={makeSession()} username="kaito" />);
    expect((screen.getByRole("button", { name: "Save profile" }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => resolve(creator));
    expect((screen.getByRole("button", { name: "Save profile" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows an alert with Retry when the load fails and keeps Save disabled", async () => {
    vi.mocked(lookupCreator).mockRejectedValueOnce(new Error("rpc down")).mockResolvedValue(creator);
    const session = makeSession();
    render(<ProfileCard session={session} username="kaito" />);
    expect((await screen.findByRole("alert")).textContent).toMatch(/Could not load your profile/);
    expect((screen.getByRole("button", { name: "Save profile" }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    await waitFor(() =>
      expect((screen.getByRole("button", { name: "Save profile" }) as HTMLButtonElement).disabled).toBe(false),
    );
    expect(lookupCreator).toHaveBeenCalledTimes(2);
    expect((screen.getByLabelText("Display name") as HTMLInputElement).value).toBe("Kaito");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("shows a busy label while saving", async () => {
    vi.mocked(lookupCreator).mockResolvedValue(creator);
    let finish!: (r: Response) => void;
    fetchMock.mockReturnValue(new Promise((r) => (finish = r)));
    render(<ProfileCard session={makeSession()} username="kaito" />);
    await waitFor(() => expect((screen.getByLabelText("Bio") as HTMLInputElement).value).toBe("old"));
    fireEvent.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("button", { name: "Saving…" })).toBeTruthy();
    await act(async () => finish(reply(200, {})));
    expect(await screen.findByText("Profile saved")).toBeTruthy();
  });

  it("shows a setting-up notice while the wallet is being created", () => {
    vi.mocked(lookupCreator).mockResolvedValue(creator);
    render(<ProfileCard session={makeSession({ user: null })} username="kaito" />);
    expect(screen.getByText("Setting up your account…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save profile" })).toBeNull();
  });
});

describe("WalletCard", () => {
  it("renders TokenBalanceList with matching token logos and grants the faucet", async () => {
    vi.mocked(readAccountBalances).mockResolvedValue({
      usdc: 12_500_000n,
      stock: 43_200_000_000_000_000n,
      stocks: [
        {
          symbol: "AAPLt",
          name: "Apple · Test",
          address: `0x${"3".repeat(40)}`,
          decimals: 18,
          balance: 43_200_000_000_000_000n,
          price: 23_136_000_000n,
        },
        {
          symbol: "COINt",
          name: "Mock Coinbase",
          address: `0x${"4".repeat(40)}`,
          decimals: 18,
          balance: 0n,
        },
      ],
    });
    fetchMock.mockResolvedValue(reply(200, { txHash: `0x${"2".repeat(64)}` }));
    const { container } = render(<WalletCard session={makeSession()} />);
    expect((await screen.findAllByText(/\$12\.50/)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Test USDC")).toBeTruthy();
    expect(screen.getByText("Apple")).toBeTruthy();
    expect(screen.getByText("0.0432 AAPLt")).toBeTruthy();
    // Zero-balance stocks stay out of the wallet list.
    expect(screen.queryByText("Coinbase")).toBeNull();
    expect(container.querySelector('img[src="/logos/usdc.svg"]')).not.toBeNull();
    expect(container.querySelector('img[src="/logos/apple.svg"]')).not.toBeNull();
    expect(screen.getByRole("switch", { name: /Hide small balances/ })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Get 50 test USDC" }));
    expect(await screen.findByText("Sent 50 test USDC to your account.")).toBeTruthy();
    expect(fetchMock.mock.calls[0][0]).toBe("/api/faucet");
    // Initial load plus the balances-changed event the faucet client fires.
    await waitFor(() => expect(readAccountBalances).toHaveBeenCalledTimes(2));
  });

  it("hides dust holdings under $1 when Hide small balances is toggled", async () => {
    vi.mocked(readAccountBalances).mockResolvedValue({
      usdc: 40_000_000n,
      stock: 0n,
      stocks: [
        {
          symbol: "NVDAt",
          name: "Mock NVIDIA",
          address: `0x${"5".repeat(40)}`,
          decimals: 18,
          balance: 2_000_000_000_000_000n, // 0.002 NVDAt @ $144.28 ≈ $0.28
          price: 14_428_000_000n,
        },
      ],
    });
    render(<WalletCard session={makeSession()} />);
    expect(await screen.findByText("NVIDIA")).toBeTruthy();
    fireEvent.click(screen.getByRole("switch", { name: /Hide small balances/ }));
    await waitFor(() => expect(screen.queryByText("NVIDIA")).toBeNull());
    expect(screen.getByText("Test USDC")).toBeTruthy();
  });

  it("says when the faucet was already used", async () => {
    vi.mocked(readAccountBalances).mockResolvedValue({ usdc: 0n, stock: 0n });
    fetchMock.mockResolvedValue(reply(409, { error: "already" }));
    render(<WalletCard session={makeSession()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Get 50 test USDC" }));
    expect(await screen.findByText("Your 50 test USDC was already sent to this account.")).toBeTruthy();
  });

  it("shows a faucet error in an alert", async () => {
    vi.mocked(readAccountBalances).mockResolvedValue({ usdc: 0n, stock: 0n });
    fetchMock.mockResolvedValue(reply(500, { error: "faucet is dry" }));
    render(<WalletCard session={makeSession()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Get 50 test USDC" }));
    expect((await screen.findByRole("alert")).textContent).toBe("faucet is dry");
  });

  it("refetches balances on the balances-changed event", async () => {
    vi.mocked(readAccountBalances)
      .mockResolvedValueOnce({ usdc: 1_000_000n, stock: 0n })
      .mockResolvedValue({ usdc: 51_000_000n, stock: 0n });
    render(<WalletCard session={makeSession()} />);
    expect((await screen.findAllByText(/\$1\.00/)).length).toBeGreaterThanOrEqual(1);
    act(() => {
      window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT));
    });
    expect((await screen.findAllByText(/\$51\.00/)).length).toBeGreaterThanOrEqual(1);
  });

  it("surfaces a throwing faucet call and releases the button", async () => {
    vi.mocked(readAccountBalances).mockResolvedValue({ usdc: 0n, stock: 0n });
    const session = makeSession({ getAccessToken: vi.fn(async () => { throw new Error("token boom"); }) });
    render(<WalletCard session={session} />);
    fireEvent.click(await screen.findByRole("button", { name: "Get 50 test USDC" }));
    expect((await screen.findByRole("alert")).textContent).toBe("token boom");
    expect((screen.getByRole("button", { name: "Get 50 test USDC" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows a setting-up notice instead of the faucet while the wallet is being created", () => {
    render(<WalletCard session={makeSession({ user: null })} />);
    expect(screen.getByText("Setting up your account…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Get 50 test USDC" })).toBeNull();
  });
});

describe("WishlistCard", () => {
  const named = () => makeSession({ user: { wallet: W, username: "kaito" } });
  const picker = () => screen.getByRole("button", { name: /^Stock you'd like/ });
  const open = () => fireEvent.keyDown(picker(), { key: "Enter" });

  it("saves the wishlist token", async () => {
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    render(<WishlistCard session={named()} />);
    await act(async () => {}); // let the wishlist load settle
    expect(picker().getAttribute("aria-label")).toBe("Stock you'd like: No preference");
    open();
    const items = await screen.findAllByRole("menuitemradio");
    expect(items[0].textContent).toContain("No preference");
    expect(items.length).toBeGreaterThan(1);
    const { getFeaturedStocks } = await import("../lib/registry");
    const token = getFeaturedStocks()[0].address;
    fireEvent.click(items[1]);
    fireEvent.click(screen.getByRole("button", { name: "Save wishlist" }));
    expect(await screen.findByText("Wishlist saved")).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/wishlist");
    expect(init.headers.authorization).toBe("Bearer tok");
    expect(JSON.parse(init.body)).toEqual({ token });
  });

  it("preselects the current wishlist and keeps Save disabled until loaded", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const current = getFeaturedStocks()[0].address;
    vi.mocked(readWishlist).mockResolvedValueOnce(current);
    render(<WishlistCard session={named()} />);
    const save = screen.getByRole("button", { name: "Save wishlist" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${getFeaturedStocks()[0].symbol}`));
    expect(save.disabled).toBe(true); // untouched: nothing to save
  });

  it("shows the current choice when the loaded address is cased differently from the option", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const option = getFeaturedStocks()[0].address;
    const recased = `0x${option.slice(2).toUpperCase()}`.replace(/^0X/, "0x");
    const flipped = recased === option ? `0x${option.slice(2).toLowerCase()}` : recased;
    expect(flipped).not.toBe(option);
    vi.mocked(readWishlist).mockResolvedValueOnce(flipped as `0x${string}`);
    render(<WishlistCard session={named()} />);
    const save = screen.getByRole("button", { name: "Save wishlist" }) as HTMLButtonElement;
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${getFeaturedStocks()[0].symbol}`));
    expect(save.disabled).toBe(true);
  });

  it("keeps an unlisted stored token selected, never sends it untouched, and saves a new pick", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const unlisted = `0x${"12".repeat(20)}` as `0x${string}`;
    vi.mocked(readWishlist).mockResolvedValueOnce(unlisted);
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    render(<WishlistCard session={named()} />);
    const currentLabel = "Current: 0x1212…1212 (no longer offered)";
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${currentLabel}`));
    const save = screen.getByRole("button", { name: "Save wishlist" }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.submit(save.closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
    const stock = getFeaturedStocks()[0].address;
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${getFeaturedStocks()[0].symbol}`) }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    expect(await screen.findByText("Wishlist saved")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token: stock });
  });

  it("keeps Save disabled when the loaded item is re-selected or picked and then restored", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const [first, second] = getFeaturedStocks();
    vi.mocked(readWishlist).mockResolvedValueOnce(first.address);
    render(<WishlistCard session={named()} />);
    const save = screen.getByRole("button", { name: "Save wishlist" }) as HTMLButtonElement;
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${first.symbol}`));
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${first.symbol}`) }));
    expect(save.disabled).toBe(true);
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${second.symbol}`) }));
    expect(save.disabled).toBe(false);
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${first.symbol}`) }));
    expect(save.disabled).toBe(true);
    fireEvent.submit(save.closest("form")!);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("treats the saved token as the new baseline", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const [a, b] = getFeaturedStocks();
    vi.mocked(readWishlist).mockResolvedValueOnce(a.address);
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    render(<WishlistCard session={named()} />);
    const save = screen.getByRole("button", { name: "Save wishlist" }) as HTMLButtonElement;
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${a.symbol}`));
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${b.symbol}`) }));
    fireEvent.click(save);
    expect(await screen.findByText("Wishlist saved")).toBeTruthy();
    expect(save.disabled).toBe(true);
    await waitFor(() => expect(screen.queryByRole("menuitemradio")).toBeNull());
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: new RegExp(`^${a.symbol}`) }));
    expect(save.disabled).toBe(false);
    fireEvent.click(save);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({ token: a.address });
  });

  it("saves the zero address when No preference is picked from a stored stock", async () => {
    const { getFeaturedStocks } = await import("../lib/registry");
    const first = getFeaturedStocks()[0];
    vi.mocked(readWishlist).mockResolvedValueOnce(first.address);
    fetchMock.mockResolvedValue(reply(200, { txHash: "0x1" }));
    render(<WishlistCard session={named()} />);
    await waitFor(() => expect(picker().getAttribute("aria-label")).toBe(`Stock you'd like: ${first.symbol}`));
    open();
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^No preference/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save wishlist" }));
    expect(await screen.findByText("Wishlist saved")).toBeTruthy();
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ token: "0x0000000000000000000000000000000000000000" });
  });

  it("renders each stock option with its logo", async () => {
    const { getFeaturedStocks, stockLogo } = await import("../lib/registry");
    render(<WishlistCard session={named()} />);
    await act(async () => {});
    open();
    const items = await screen.findAllByRole("menuitemradio");
    expect(items).toHaveLength(getFeaturedStocks().length + 1);
    const withLogo = getFeaturedStocks().filter((s) => stockLogo(s.symbol));
    expect(withLogo.length).toBeGreaterThan(0);
    for (const s of withLogo) {
      const item = items.find((el) => el.textContent?.startsWith(s.symbol))!;
      expect(item.querySelector(`img[src="${stockLogo(s.symbol)}"]`)).not.toBeNull();
    }
  });

  it("shows a setting-up notice while the wallet is being created", () => {
    render(<WishlistCard session={makeSession({ user: null })} />);
    expect(screen.getByText("Setting up your account…")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Save wishlist" })).toBeNull();
  });
});
