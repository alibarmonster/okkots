// Task C dashboard tests: identity comes from the session (privy) or
// the URL query (dev, labelled), the data surface renders a loading
// skeleton while fetching and the named env-var notice when the indexer
// is unconfigured instead of zeros, and a failed refund surfaces the
// revert reason out of the wallet error chain. All fetches are stubbed;
// no network is touched.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nav = vi.hoisted(() => ({ params: {} as Record<string, string | null> }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (key: string) => nav.params[key] ?? null }),
}));

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readPortfolio: vi.fn() };
});

import CreatorGiftPage from "../components/CreatorGiftPage";
import DashboardPage from "../app/dashboard/page";
import { readPortfolio } from "../lib/escrow";
import { resetRegistryForTests } from "../lib/registry";
import { buildPrivySession, SessionContext } from "../lib/session";
import { handleHash } from "../lib/voucher";

const ESCROW = `0x${"1".repeat(40)}`;
const ENV_KEYS = ["NEXT_PUBLIC_INDEXER_HTTP", "NEXT_PUBLIC_ESCROW_ADDRESS"] as const;
let savedEnv: Record<string, string | undefined>;

/** Portfolio row the live state renders. */
function portfolio() {
  return {
    platform: "twitch",
    handle: "alice",
    totalGifts: 3,
    pendingAmount: 2n,
    pendingCostBasis: 100_00000000n,
    claimedAmount: 1n,
    claimedCostBasis: 50_00000000n,
  };
}

beforeEach(() => {
  resetRegistryForTests();
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  nav.params = { platform: "twitch", handle: "alice" };
  vi.mocked(readPortfolio).mockReset();
  vi.stubGlobal("ethereum", { request: vi.fn() });
});

afterEach(() => {
  cleanup();
  resetRegistryForTests();
  vi.unstubAllGlobals();
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

describe("dashboard", () => {
  it("names the missing env var when the indexer is unconfigured, instead of zeros", () => {
    render(<DashboardPage />);
    expect(screen.getByRole("status").textContent).toContain(
      "indexer not configured: set NEXT_PUBLIC_INDEXER_HTTP",
    );
    expect(screen.queryByTestId("portfolio-skeleton")).toBeNull();
    expect(readPortfolio).not.toHaveBeenCalled();
  });

  it("renders the skeleton with the final grid while loading", () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    vi.mocked(readPortfolio).mockReturnValue(new Promise(() => {}));
    render(<DashboardPage />);
    for (const key of ["portfolio value", "pending", "claimed", "gifts received", "gifts sent"]) {
      expect(screen.getByText(key)).toBeDefined();
    }
  });

  it("renders the live portfolio in dev mode, labelled", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    render(<DashboardPage />);
    expect((await screen.findByText("@alice on twitch")).textContent).toContain("alice");
    expect(screen.getByText(/\$150\.00/)).toBeDefined();
    expect(screen.getByText(/dev session/)).toBeDefined();
    expect(screen.queryByTestId("portfolio-skeleton")).toBeNull();
  });

  it("takes identity from the privy session, ignoring the URL query", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    nav.params = { platform: "twitch", handle: "someoneelse" };
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    const session = buildPrivySession({
      ready: true,
      user: { linkedAccounts: [{ type: "twitch_oauth", username: "rani" }] },
      login: () => {},
      logout: async () => {},
      getAccessToken: async () => null,
    });
    render(
      <SessionContext.Provider value={session}>
        <DashboardPage />
      </SessionContext.Provider>,
    );
    await waitFor(() => expect(readPortfolio).toHaveBeenCalled());
    expect(vi.mocked(readPortfolio).mock.calls[0][0]).toBe(handleHash("twitch", "rani"));
  });

  it("surfaces the revert reason when a refund fails", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(JSON.stringify({
        data: {
          giftsSent: [
            {
              id: `0x${"ab".repeat(32)}`,
              status: "PENDING",
              token: `0x${"0c".repeat(20)}`,
              rawAmount: "1000000000000000000",
              costBasisUSD: "100000000",
              expiryTimestamp: "1",
            },
          ],
          contributions: [],
          pots: [],
        },
      }), { status: 200, headers: { "content-type": "application/json" } })),
    );
    const request = vi.fn(async (args: { method: string }) => {
      if (args.method === "eth_requestAccounts") return [`0x${"d".repeat(40)}`];
      throw { error: { message: "execution reverted: NotYetExpired()" } };
    });
    vi.stubGlobal("ethereum", { request });

    render(<DashboardPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Connect wallet" }));
    fireEvent.click(await screen.findByRole("button", { name: "Refund" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "execution reverted: NotYetExpired()",
    );
  });

  it("registers an okkots-only username in the dashboard so /[handle] works immediately", async () => {
    render(<DashboardPage />);

    fireEvent.change(screen.getByLabelText("Username"), { target: { value: "kaito" } });
    fireEvent.change(screen.getByLabelText("Display name"), { target: { value: "Kaito" } });
    fireEvent.change(screen.getByLabelText("Creator bio"), {
      target: { value: "Live coding & tokenized equities." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Register username" }));

    expect(screen.getByRole("link", { name: "Open gift page" }).getAttribute("href")).toBe("/kaito");
    expect(screen.getByRole("link", { name: "Visit /kaito" }).getAttribute("href")).toBe("/kaito");

    cleanup();

    render(<CreatorGiftPage handle="kaito" />);
    expect(screen.getByRole("heading", { level: 1, name: "Kaito" })).toBeDefined();
    expect(screen.getByText("Live coding & tokenized equities.")).toBeDefined();
    // the gift widget addresses the new handle and waits for an amount
    expect(screen.getByRole("button", { name: "Enter an amount" })).toBeDefined();
    expect(screen.getByText("to @kaito")).toBeDefined();
  });

  it("renders studio navigation without guild items and switches tabs cleanly", () => {
    render(<DashboardPage />);

    const studioNav = screen.getByRole("navigation", { name: "Studio" });
    expect(studioNav.textContent).not.toMatch(/Guild|Quest|Battle|Jury|Treasury/i);

    const breadcrumb = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(breadcrumb.textContent).toContain("Overview");

    fireEvent.click(screen.getByRole("button", { name: /^Overlay$/i }));
    expect(breadcrumb.textContent).toContain("Overlay");
    expect(screen.getByText("Add it to OBS")).toBeDefined();

    fireEvent.click(screen.getByRole("button", { name: /^Profile & link$/i }));
    expect(breadcrumb.textContent).toContain("Profile & link");
    expect(screen.getByLabelText("Username")).toBeDefined();
  });

  it("surfaces pending incoming gifts in Needs your attention and caught-up state otherwise", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            data: {
              GiftEntity: [
                {
                  id: `0x${"cd".repeat(32)}`,
                  status: "PENDING",
                  sender: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
                  token: `0x${"0c".repeat(20)}`,
                  rawAmount: "1000000000000000000",
                  costBasisUSD: "2500000000",
                  cardTheme: "diamond hands",
                  message: "keep building",
                  nftTokenId: null,
                },
              ],
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      ),
    );

    render(<DashboardPage />);
    const claimLinks = await screen.findAllByRole("link", { name: "Claim" });
    expect(claimLinks[0].getAttribute("href")).toBe(`/claim/0x${"cd".repeat(32)}`);
    expect(screen.getAllByText("$25.00").length).toBeGreaterThanOrEqual(1);

    cleanup();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ data: { GiftEntity: [] } }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    render(<DashboardPage />);
    expect(await screen.findByText(/You’re all caught up/)).toBeDefined();
  });
});
