// F1 pot claim page tests: the badge mirrors the escrow's milestone
// stage machine (proposed → challenge window → disputed → resolved →
// rejected), the finalize button appears only once the window has
// closed, the claim button appears only on a RESOLVED pot, and both
// send the right lifecycle call data through the stubbed wallet. All
// indexer reads are stubbed; no network is touched.
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  useParams: () => ({ potId: "0x0000000000000000000000000000000000000000000000000000000000000b17" }),
}));

const sessionMock = vi.hoisted(() => ({ useSession: vi.fn() }));
vi.mock("../lib/session", async (orig) => {
  const actual = await orig<typeof import("../lib/session")>();
  return { ...actual, useSession: sessionMock.useSession };
});

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readPot: vi.fn() };
});

import PotClaimPage from "../app/claim/pot/[potId]/page";
import { OKKOTS_BUILDER_SUFFIX, type PotMilestoneRow, type PotRow, readPot } from "../lib/escrow";

const SUFFIX = OKKOTS_BUILDER_SUFFIX.slice(2);

const POT_ID = "0x0000000000000000000000000000000000000000000000000000000000000b17";
const ESCROW = `0x${"1".repeat(40)}`;
const TOKEN = `0x${"a".repeat(40)}`;
const RECIPIENT = `0x${"2".repeat(40)}`;
const PROOF = "ipfs://clip-of-the-boss-kill";

type RequestArgs = { method: string; params?: unknown[] };

let request: ReturnType<typeof vi.fn>;

beforeEach(() => {
  sessionMock.useSession.mockReturnValue({
    mode: "dev",
    ready: true,
    authenticated: false,
    user: null,
    login: vi.fn(),
    getAccessToken: vi.fn(async () => null),
  });
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  request = vi.fn(async (args: RequestArgs): Promise<unknown> => {
    if (args.method === "eth_requestAccounts") return [`0x${"b".repeat(40)}`];
    return "0xdeadbeef";
  });
  (window as unknown as { ethereum: unknown }).ethereum = { request };
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

/** One PENDING pot row. */
function potRow(over: Partial<PotRow> = {}): PotRow {
  return {
    status: "PENDING",
    token: TOKEN,
    tokenDecimals: 18,
    milestoneHash: `0x${"0".repeat(64)}`,
    expiry: 9999999999n,
    total: 10n ** 18n,
    costBasisUSD: 100_00000000n,
    ...over,
  };
}

/** One milestone row, PROPOSED unless overridden. */
function milestoneRow(over: Partial<PotMilestoneRow> = {}): PotMilestoneRow {
  return {
    stage: "PROPOSED",
    proposer: TOKEN,
    recipient: RECIPIENT,
    disputer: null,
    challengeDeadline: BigInt(Math.floor(Date.now() / 1000) + 1800),
    bond: 0n,
    proofURI: PROOF,
    ...over,
  };
}

/** Render with the indexer answering one pot + milestone pair. */
function mockPot(p: PotRow, m: PotMilestoneRow | null) {
  vi.mocked(readPot).mockResolvedValue({ pot: p, milestone: m });
}

describe("PotClaimPage", () => {
  it("shows the proposed badge with the live challenge window and no buttons", async () => {
    mockPot(potRow(), milestoneRow());
    render(<PotClaimPage />);

    expect(await screen.findByText("milestone proposed")).toBeTruthy();
    expect(screen.getByText(/challenge window closes in/)).toBeTruthy();
    expect(screen.getByText(`proof: ${PROOF}`)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Finalize milestone" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Claim pot" })).toBeNull();
  });

  it("offers finalize once the challenge window has closed", async () => {
    const closed = milestoneRow({ challengeDeadline: BigInt(Math.floor(Date.now() / 1000) - 60) });
    mockPot(potRow(), closed);
    render(<PotClaimPage />);

    expect(await screen.findByText("challenge window closed")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Finalize milestone" }));
    await waitFor(() => expect(request).toHaveBeenCalled());
    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction");
    expect(send).toBeDefined();
    const tx = (send![0] as RequestArgs).params![0] as { to: string; data: string };
    expect(tx.to.toLowerCase()).toBe(ESCROW);
    // finalizePotMilestone(bytes32) selector + the pot id + the Builder Code suffix
    expect(tx.data.startsWith("0x")).toBe(true);
    expect(tx.data.length).toBe(10 + 64 + SUFFIX.length);
    expect(tx.data.endsWith(SUFFIX)).toBe(true);
    expect(tx.data.slice(10, 74)).toBe(POT_ID.slice(2));
  });

  it("shows the disputed badge and never offers a claim", async () => {
    mockPot(potRow(), milestoneRow({ stage: "DISPUTED", disputer: TOKEN, bond: 1_00000000n }));
    render(<PotClaimPage />);

    expect(await screen.findByText("disputed")).toBeTruthy();
    expect(screen.getByText(/the signer upholds it/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Claim pot" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Finalize milestone" })).toBeNull();
  });

  it("claims a RESOLVED pot with the unsigned claimResolvedPot call", async () => {
    mockPot(potRow(), milestoneRow({ stage: "RESOLVED" }));
    render(<PotClaimPage />);

    expect(await screen.findByText("finalized")).toBeTruthy();
    expect(screen.getByText(/payout lands on/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Claim pot" }));
    await waitFor(() => expect(request).toHaveBeenCalled());
    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction");
    expect(send).toBeDefined();
    const tx = (send![0] as RequestArgs).params![0] as { to: string; data: string };
    expect(tx.to.toLowerCase()).toBe(ESCROW);
    // claimResolvedPot(bytes32) selector + the pot id + the Builder Code suffix
    expect(tx.data.startsWith("0x")).toBe(true);
    expect(tx.data.length).toBe(10 + 64 + SUFFIX.length);
    expect(tx.data.endsWith(SUFFIX)).toBe(true);
    expect(tx.data.slice(10, 74)).toBe(POT_ID.slice(2));
  });

  it("shows the rejected badge with the refund hint and no buttons", async () => {
    mockPot(potRow(), milestoneRow({ stage: "REJECTED" }));
    render(<PotClaimPage />);

    expect(await screen.findByText("rejected")).toBeTruthy();
    expect(screen.getByText(/contributors may refund/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Claim pot" })).toBeNull();
  });

  it("surfaces the indexer failure instead of an empty card", async () => {
    vi.mocked(readPot).mockRejectedValue(new Error("no pot indexed for id 0x…"));
    render(<PotClaimPage />);

    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/no pot indexed/)).toBeTruthy();
  });
});

describe("PotClaimPage creator claim", () => {
  const signedIn = () =>
    sessionMock.useSession.mockReturnValue({
      mode: "privy",
      ready: true,
      authenticated: true,
      user: { wallet: `0x${"d".repeat(40)}`, username: "alice" },
      login: vi.fn(),
      getAccessToken: vi.fn(async () => "tok"),
    });

  it("offers Claim as creator for a signed-in account on a pot with no proposal", async () => {
    signedIn();
    mockPot(potRow(), null);
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ txHash: "0xpotclaim" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    render(<PotClaimPage />);

    fireEvent.click(await screen.findByRole("button", { name: "Claim as creator" }));
    expect(await screen.findByText(/Sent: 0xpotclaim/)).toBeTruthy();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/claim");
    expect(JSON.parse(init.body as string)).toEqual({ potId: POT_ID });
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer tok");
    vi.unstubAllGlobals();
  });

  it("no creator claim while a proposal is live", async () => {
    signedIn();
    mockPot(potRow(), milestoneRow());
    render(<PotClaimPage />);
    expect(await screen.findByText("milestone proposed")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Claim as creator" })).toBeNull();
  });

  it("shows the route error for a failed creator claim", async () => {
    signedIn();
    mockPot(potRow(), null);
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ error: "not the creator" }), { status: 403 })));
    render(<PotClaimPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Claim as creator" }));
    expect((await screen.findByRole("alert")).textContent).toBe("not the creator");
    vi.unstubAllGlobals();
  });

  it("no creator claim on a disputed pot (the signer rules on it)", async () => {
    signedIn();
    mockPot(potRow(), milestoneRow({ stage: "DISPUTED", disputer: TOKEN as `0x${string}`, bond: 1_00000000n }));
    render(<PotClaimPage />);
    expect(await screen.findByText(/disputed/i)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Claim as creator" })).toBeNull();
  });

  it("a double click sends one claim request", async () => {
    signedIn();
    mockPot(potRow(), null);
    let finish!: (r: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>((r) => (finish = r)));
    vi.stubGlobal("fetch", fetchMock);
    render(<PotClaimPage />);
    const button = await screen.findByRole("button", { name: "Claim as creator" });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    expect((button as HTMLButtonElement).disabled).toBe(true);
    finish(new Response(JSON.stringify({ txHash: "0xpotclaim" }), { status: 200 }));
    expect(await screen.findByText(/Sent: 0xpotclaim/)).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
