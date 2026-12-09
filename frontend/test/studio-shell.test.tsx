// StudioShell header: the account dropdown replaces the address pill, and
// Disconnect signs out. Balance reads are stubbed.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/swap", async (orig) => ({ ...(await orig<typeof import("../lib/swap")>()), readStockBalance: vi.fn() }));

import { StudioShell } from "../components/dashboard/StudioShell";
import { readStockBalance } from "../lib/swap";
import { BALANCES_CHANGED_EVENT } from "../lib/faucet";
import type { Session } from "../lib/session";

const W = `0x${"a".repeat(40)}` as const;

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
    signTypedData: vi.fn(),
    refreshUsername: vi.fn(async () => {}),
    ...over,
  } as Session;
}

function shell(session: Session, handle?: string) {
  return render(
    <StudioShell activeTab="overview" onTabChange={() => {}} session={session} wallet={W} handle={handle}>
      <p>body</p>
    </StudioShell>,
  );
}

let saved: Record<string, string | undefined>;
beforeEach(() => {
  saved = { c: process.env.NEXT_PUBLIC_CHAIN_ID, p: process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS };
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  process.env.NEXT_PUBLIC_PAY_TOKEN_ADDRESS = `0x${"c".repeat(40)}`;
  vi.mocked(readStockBalance).mockReset();
  vi.mocked(readStockBalance).mockResolvedValue(50_000_000n);
});
afterEach(() => {
  cleanup();
  for (const [k, key] of [["c", "NEXT_PUBLIC_CHAIN_ID"], ["p", "NEXT_PUBLIC_PAY_TOKEN_ADDRESS"]] as const) {
    if (saved[k] === undefined) delete process.env[key];
    else process.env[key] = saved[k];
  }
});

describe("StudioShell account dropdown", () => {
  it("shows the account trigger with the short address instead of the old pill", async () => {
    shell(makeSession());
    const trigger = screen.getByRole("button", { name: /Account/ });
    expect(trigger.textContent).toContain("0xaAaA…aaAa");
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    await waitFor(() => expect(trigger.textContent).toContain("$50"));
  });

  it("shows @username as the name when the session has one", () => {
    shell(makeSession({ user: { wallet: W, username: "kaito" } }), "kaito");
    expect(screen.getByRole("button", { name: /Account/ }).textContent).toContain("@kaito");
  });

  it("refetches the balance when balances change", async () => {
    shell(makeSession());
    await waitFor(() => expect(readStockBalance).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT));
    await waitFor(() => expect(readStockBalance).toHaveBeenCalledTimes(2));
  });

  it("shows the chain badge and explorer link in the menu", async () => {
    shell(makeSession());
    fireEvent.keyDown(screen.getByRole("button", { name: /Account/ }), { key: "Enter" });
    expect(await screen.findByText("Base Sepolia")).toBeTruthy();
    const link = screen.getByRole("menuitem", { name: /View on explorer/ }) as HTMLAnchorElement;
    expect(link.href).toMatch(/^https:\/\/sepolia\.basescan\.org\/address\/0x/);
  });

  it("drops the balance when the read fails", async () => {
    vi.mocked(readStockBalance).mockRejectedValue(new Error("rpc"));
    shell(makeSession());
    const trigger = screen.getByRole("button", { name: /Account/ });
    await waitFor(() => expect(readStockBalance).toHaveBeenCalled());
    await waitFor(() => expect(trigger.querySelector(".animate-pulse")).toBeNull());
    expect(trigger.textContent).not.toContain("$");
  });

  it("Disconnect signs out", async () => {
    const session = makeSession();
    shell(session);
    fireEvent.keyDown(screen.getByRole("button", { name: /Account/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Disconnect/ }));
    expect(session.logout).toHaveBeenCalledTimes(1);
  });
});
