// StudioShell header: the account dropdown replaces the address pill, and
// Disconnect signs out. Balance reads are stubbed.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../lib/balances", () => ({ readAccountBalances: vi.fn() }));

import { StudioShell } from "../components/dashboard/StudioShell";
import { readAccountBalances } from "../lib/balances";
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

beforeEach(() => {
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  vi.mocked(readAccountBalances).mockReset();
  vi.mocked(readAccountBalances).mockResolvedValue({ usdc: 50_000_000n, stock: 0n });
});
afterEach(cleanup);

describe("StudioShell account dropdown", () => {
  it("shows the account trigger with the short address instead of the old pill", async () => {
    shell(makeSession());
    const trigger = screen.getByRole("button", { name: /Account/ });
    expect(trigger.textContent).toContain("0xaAaA…aAaA".slice(0, 6));
    expect(screen.getByRole("button", { name: "Sign out" })).toBeTruthy();
    await waitFor(() => expect(trigger.textContent).toContain("$50"));
  });

  it("shows @username as the name when the session has one", () => {
    shell(makeSession({ user: { wallet: W, username: "kaito" } }), "kaito");
    expect(screen.getByRole("button", { name: /Account/ }).textContent).toContain("@kaito");
  });

  it("refetches the balance when balances change", async () => {
    shell(makeSession());
    await waitFor(() => expect(readAccountBalances).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new Event(BALANCES_CHANGED_EVENT));
    await waitFor(() => expect(readAccountBalances).toHaveBeenCalledTimes(2));
  });

  it("Disconnect signs out", async () => {
    const session = makeSession();
    shell(session);
    fireEvent.keyDown(screen.getByRole("button", { name: /Account/ }), { key: "Enter" });
    fireEvent.click(await screen.findByRole("menuitem", { name: /Disconnect/ }));
    expect(session.logout).toHaveBeenCalledTimes(1);
  });
});
