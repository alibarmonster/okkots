// Task C dashboard tests: identity comes from the session (privy) or
// the URL query (dev, labelled), the data surface renders a loading
// skeleton while fetching and the named env-var notice when the indexer
// is unconfigured instead of zeros, and a failed refund surfaces the
// revert reason out of the wallet error chain. All fetches are stubbed;
// no network is touched.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getAddress } from "viem";

const nav = vi.hoisted(() => ({ params: {} as Record<string, string | null>, replace: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => ({ get: (key: string) => nav.params[key] ?? null }),
  useRouter: () => ({ push: vi.fn(), replace: nav.replace }),
}));

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readPortfolio: vi.fn(), readWishlist: vi.fn(async () => null) };
});
vi.mock("../lib/names", async (orig) => {
  const actual = await orig<typeof import("../lib/names")>();
  return { ...actual, lookupCreator: vi.fn(async () => ({ displayName: "Alice", bio: "" })) };
});
vi.mock("../lib/balances", () => ({ readAccountBalances: vi.fn(async () => ({ usdc: 0n, stock: 0n })) }));
vi.mock("../lib/faucet", async (orig) => {
  const actual = await orig<typeof import("../lib/faucet")>();
  return { ...actual, requestFaucet: vi.fn() };
});

import DashboardPage from "../app/dashboard/page";
import { readPortfolio } from "../lib/escrow";
import { buildPrivySession, SessionContext, type Session } from "../lib/session";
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
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  nav.params = { username: "alice" };
  vi.mocked(readPortfolio).mockReset();
  vi.stubGlobal("ethereum", { request: vi.fn() });
});

afterEach(() => {
  cleanup();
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
    expect(screen.getByText("dev session — identity from ?username=, unverified")).toBeDefined();
    expect(screen.queryByTestId("portfolio-skeleton")).toBeNull();
  });

  it("takes identity from the privy session, ignoring the URL query", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    nav.params = { username: "someoneelse" };
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    const session = buildPrivySession(
      {
        ready: true,
        authenticated: true,
        user: {
          linkedAccounts: [
            { type: "email", address: "alice@example.com" },
            { type: "wallet", walletClientType: "privy", address: `0x${"a".repeat(40)}` },
          ],
        },
        login: () => {},
        logout: async () => {},
        getAccessToken: async () => null,
      },
      { username: "alice", usernameReady: true, refresh: async () => {} },
    );
    render(
      <SessionContext.Provider value={session}>
        <DashboardPage />
      </SessionContext.Provider>,
    );
    await waitFor(() => expect(readPortfolio).toHaveBeenCalled());
    expect(vi.mocked(readPortfolio).mock.calls[0][0]).toBe(handleHash("okkots", "alice"));
  });

  it("surfaces the revert reason when a refund fails", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body: string }) => new Response(JSON.stringify({
        data: (JSON.parse(init.body) as { query: string }).query.includes("IncomingGifts") ? { GiftEntity: [] } : {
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

    // the positions read speaks Hasura: where/_eq, String! variables
    const fetchMock = vi.mocked(globalThis.fetch);
    const sent = fetchMock.mock.calls
      .map((call) => JSON.parse((call[1] as { body: string }).body) as { query: string; variables: Record<string, string> })
      .find((body) => body.query.includes("giftsSent"))!;
    expect(sent.query).toContain("giftsSent: GiftEntity(where: { sender: { _eq: $sender } })");
    expect(sent.query).toContain("contributions: ContributionEntity(where: { contributor: { _eq: $sender } })");
    expect(sent.query).toContain("$sender: String!");
    expect(sent.query).not.toContain("handleHash");
    // the lowercase wallet is sent checksummed, matching Envio's stored casing
    expect(sent.variables.sender).toBe(getAddress(`0x${"d".repeat(40)}`));
    expect(sent.variables.sender).not.toBe(`0x${"d".repeat(40)}`);
    expect(sent.query).not.toMatch(/filter:|\bequal:|Bytes!|ById\(/);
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
    // dev mode is read-only: the link card, never the signing profile form
    expect(screen.getByText("Share your okkots gift link")).toBeDefined();
    expect(screen.queryByLabelText("Display name")).toBeNull();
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
                  unlockTimestamp: "0",
                  expiryTimestamp: "99999999999",
                },
                {
                  // expired but not yet refunded: the escrow would revert a claim
                  id: `0x${"ef".repeat(32)}`,
                  status: "PENDING",
                  sender: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
                  token: `0x${"0c".repeat(20)}`,
                  rawAmount: "1000000000000000000",
                  costBasisUSD: "100000000",
                  cardTheme: "stonks",
                  message: "too late",
                  nftTokenId: null,
                  unlockTimestamp: "0",
                  expiryTimestamp: "1",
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
    // the expired gift is listed but offers no Claim anywhere
    expect(claimLinks.every((a) => a.getAttribute("href") !== `/claim/0x${"ef".repeat(32)}`)).toBe(true);
    // the incoming read speaks Hasura and asks for the newest gifts first
    const incoming = JSON.parse((vi.mocked(globalThis.fetch).mock.calls[0][1] as { body: string }).body) as {
      query: string;
      variables: Record<string, unknown>;
    };
    expect(incoming.query).toContain("GiftEntity(\n      where: { handleHash: { _eq: $handleHash } }");
    expect(incoming.query).toContain("order_by: { expiryTimestamp: desc }");
    expect(incoming.query).toContain("$handleHash: String!, $limit: Int!");
    expect(incoming.query).not.toMatch(/filter:|\bequal:|Bytes!|ById\(/);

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

  it("says the incoming gifts read failed instead of claiming all caught up", async () => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response(JSON.stringify({ data: null, errors: [{ message: "field not found" }] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );

    render(<DashboardPage />);
    const alerts = await screen.findAllByRole("alert");
    expect(alerts.some((a) => a.textContent?.includes("field not found"))).toBe(true);
    expect(screen.queryByText(/You’re all caught up/)).toBeNull();
  });
});

const WALLET = `0x${"a".repeat(40)}` as const;
const loginMock = vi.fn();

/** A privy session whose identity is built the same way the provider builds it. */
function privySession(over: { authenticated?: boolean; wallet?: boolean; username?: string; usernameReady?: boolean; ready?: boolean } = {}): Session {
  const { authenticated = true, wallet = true, username, usernameReady = true, ready = true } = over;
  return buildPrivySession(
    {
      ready,
      authenticated,
      user: authenticated
        ? {
            linkedAccounts: [
              { type: "email", address: "alice@example.com" },
              ...(wallet ? [{ type: "wallet", walletClientType: "privy", address: WALLET }] : []),
            ],
          }
        : null,
      login: loginMock,
      logout: async () => {},
      getAccessToken: async () => "tok",
    },
    { username, usernameReady, refresh: async () => {} },
  );
}

function renderWith(session: Session) {
  return render(
    <SessionContext.Provider value={session}>
      <DashboardPage />
    </SessionContext.Provider>,
  );
}

function stubIndexer(positions: unknown = { giftsSent: [], contributions: [] }) {
  const fetchMock = vi.fn(async (_url: string, init: { body: string }) => {
    const { query } = JSON.parse(init.body) as { query: string };
    const data = query.includes("IncomingGifts") ? { GiftEntity: [] } : query.includes("PotEntity(where: { id") ? { pots: [] } : positions;
    return new Response(JSON.stringify({ data }), { status: 200, headers: { "content-type": "application/json" } });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("dashboard (privy)", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_INDEXER_HTTP = "http://127.0.0.1:8080";
    vi.mocked(readPortfolio).mockResolvedValue(portfolio());
    stubIndexer();
  });

  it("shows loading until Privy is ready", () => {
    renderWith(privySession({ ready: false, authenticated: false }));
    expect(screen.getByText("loading")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Sign in with email" })).toBeNull();
  });

  it("asks a signed-out visitor to sign in with email", () => {
    loginMock.mockClear();
    renderWith(privySession({ authenticated: false }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in with email" }));
    expect(loginMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("navigation", { name: "Studio" })).toBeNull();
    expect(readPortfolio).not.toHaveBeenCalled();
  });

  it("lets a user stuck in account setup sign out, then goes home", async () => {
    const session = privySession({ wallet: false });
    renderWith(session);
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/"));
    expect(nav.replace).toHaveBeenCalledTimes(1);
  });

  it("shows account setup while the wallet or username is pending", () => {
    const { unmount } = renderWith(privySession({ wallet: false }));
    expect(screen.getByText("Setting up your account…")).toBeDefined();
    unmount();
    renderWith(privySession({ username: undefined, usernameReady: false }));
    expect(screen.getByText("Setting up your account…")).toBeDefined();
    expect(screen.queryByText("Create your okkots page")).toBeNull();
    expect(readPortfolio).not.toHaveBeenCalled();
  });

  it("a signed-in account without a username gets onboarding, wallet and sent gifts, and only two tabs", async () => {
    renderWith(privySession());
    const studioNav = screen.getByRole("navigation", { name: "Studio" });
    expect(screen.getByRole("button", { name: /^Overview$/ })).toBeDefined();
    expect(screen.getByRole("button", { name: /^Sent & refunds$/ })).toBeDefined();
    expect(studioNav.textContent).not.toContain("Overlay");
    expect(studioNav.textContent).not.toContain("Incoming gifts");
    expect(screen.getByText("Create your okkots page")).toBeDefined();
    expect(screen.getByText("Your wallet")).toBeDefined();
    expect(await screen.findByText("Sent gifts & expired refunds")).toBeDefined();
    expect(screen.queryByText("Your wishlist")).toBeNull();
    expect(readPortfolio).not.toHaveBeenCalled();
  });

  it("swaps onboarding for the creator studio once the session has the username", async () => {
    const { rerender } = renderWith(privySession());
    expect(screen.getByText("Create your okkots page")).toBeDefined();
    expect(screen.queryByRole("link", { name: /View creator page/ })).toBeNull();
    rerender(
      <SessionContext.Provider value={privySession({ username: "alice" })}>
        <DashboardPage />
      </SessionContext.Provider>,
    );
    expect(screen.queryByText("Create your okkots page")).toBeNull();
    expect(screen.getByRole("button", { name: /^Overlay$/ })).toBeDefined();
  });

  it("hides account-wallet refunds with an honest note", async () => {
    stubIndexer({
      giftsSent: [
        {
          id: `0x${"ab".repeat(32)}`,
          status: "PENDING",
          token: `0x${"0c".repeat(20)}`,
          rawAmount: "1",
          costBasisUSD: "100000000",
          expiryTimestamp: "1",
        },
      ],
      contributions: [],
    });
    renderWith(privySession());
    expect(
      await screen.findByText(
        "Refunds go back to the sending wallet; refunding from your account wallet isn't available yet.",
      ),
    ).toBeDefined();
    expect(screen.queryByRole("button", { name: "Refund" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Connect wallet" })).toBeNull();
  });

  it("a creator's studio reads the okkots handle hash", async () => {
    renderWith(privySession({ username: "alice" }));
    await waitFor(() => expect(readPortfolio).toHaveBeenCalled());
    expect(vi.mocked(readPortfolio).mock.calls[0][0]).toBe(handleHash("okkots", "alice"));
    expect(screen.getByText("signed in as @alice")).toBeDefined();
    expect(screen.queryByText("Create your okkots page")).toBeNull();
    expect(screen.getByRole("link", { name: /View creator page/ }).getAttribute("href")).toBe("/alice");
    fireEvent.click(screen.getByRole("button", { name: /^Overlay$/ }));
    expect(screen.getByDisplayValue(/\/overlay\/okkots\/alice$/)).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: /^Profile & link$/ }));
    expect(await screen.findByText("Your wishlist")).toBeDefined();
    expect(screen.getByLabelText("Display name")).toBeDefined();
  });

  it("sent gifts are read for the embedded wallet across handles", async () => {
    const fetchMock = stubIndexer();
    renderWith(privySession({ username: "alice" }));
    await waitFor(() => {
      const bodies = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body) as { query: string; variables: Record<string, string> });
      expect(bodies.some((b) => b.query.includes("giftsSent"))).toBe(true);
    });
    const sent = fetchMock.mock.calls
      .map((c) => JSON.parse(c[1].body) as { query: string; variables: Record<string, string> })
      .find((b) => b.query.includes("giftsSent"))!;
    expect(sent.query).not.toContain("handleHash");
    expect(sent.variables.sender).toBe(getAddress(WALLET));
    expect(sent.variables.handleHash).toBeUndefined();
  });

  it("reads the pots of the wallet's contributions with a String! list", async () => {
    const fetchMock = stubIndexer({
      giftsSent: [],
      contributions: [{ id: "p1-0xa", potId: "p1", amount: "5", costBasisUSD: "100", refunded: false }],
    });
    renderWith(privySession());
    await waitFor(() => {
      const bodies = fetchMock.mock.calls.map((c) => JSON.parse(c[1].body) as { query: string; variables: Record<string, unknown> });
      expect(bodies.some((b) => b.query.includes("PotEntity(where: { id: { _in: $ids } })"))).toBe(true);
    });
    const pots = fetchMock.mock.calls
      .map((c) => JSON.parse(c[1].body) as { query: string; variables: Record<string, unknown> })
      .find((b) => b.query.includes("PotEntity"))!;
    expect(pots.query).toContain("$ids: [String!]!");
    expect(pots.variables.ids).toEqual(["p1"]);
  });
});
