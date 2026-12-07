// POST /api/claim with { potId }: owner-gated claimPot relay. Privy, the
// pot read, name reads and the relayer are mocked; nothing hits the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, parseAbi } from "viem";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  readNameOf: vi.fn(),
  readOwnerOf: vi.fn(),
  readPot: vi.fn(),
  readPotStage: vi.fn(),
}));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    verifyAuthToken = mocks.verifyAuthToken;
    getUserById = mocks.getUserById;
  },
}));
vi.mock("../lib/server/relayer", () => ({ requireRelayer: mocks.requireRelayer }));
vi.mock("../lib/names", async (orig) => ({
  ...(await orig<typeof import("../lib/names")>()),
  readNameOf: mocks.readNameOf,
  readOwnerOf: mocks.readOwnerOf,
}));
vi.mock("../lib/escrow", async (orig) => ({
  ...(await orig<typeof import("../lib/escrow")>()),
  readPot: mocks.readPot,
  readPotStage: mocks.readPotStage,
}));

import { POST } from "../app/api/claim/route";
import { PotNotIndexedError } from "../lib/escrow";
import { handleHash } from "../lib/voucher";

const SIGNER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const WALLET = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const ESCROW = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const POT_ID = `0x${"22".repeat(32)}` as `0x${string}`;
const MILESTONE = `0x${"33".repeat(32)}` as `0x${string}`;
const TX_HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
const KEYS = ["SIGNER_PK", "NEXT_PUBLIC_ESCROW_ADDRESS", "NEXT_PUBLIC_CHAIN_ID", "NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET"] as const;
const potAbi = parseAbi(["function claimPot(bytes32,(bytes32,bytes32,address,bytes32,uint256),bytes)"]);
let saved: Record<string, string | undefined>;

function pot(over: Record<string, unknown> = {}) {
  return {
    status: "PENDING",
    token: ESCROW,
    tokenDecimals: 6,
    handleHash: handleHash("okkots", "alice"),
    milestoneHash: MILESTONE,
    expiry: 9999999999n,
    total: 10n,
    costBasisUSD: 10n,
    ...over,
  };
}

function post(body: unknown, authorization?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authorization) headers.authorization = authorization;
  return POST(new Request("http://localhost/api/claim", { method: "POST", headers, body: JSON.stringify(body) }));
}

function signedIn(): void {
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
  process.env.PRIVY_APP_SECRET = "app-secret";
  mocks.verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
  mocks.getUserById.mockResolvedValue({
    linkedAccounts: [{ type: "wallet", walletClientType: "privy", address: WALLET }],
  });
}

function owner(): void {
  mocks.readNameOf.mockResolvedValue("alice");
  mocks.readOwnerOf.mockResolvedValue(WALLET);
}

beforeEach(() => {
  saved = {};
  for (const k of KEYS) {
    saved[k] = process.env[k];
    delete process.env[k];
  }
  process.env.SIGNER_PK = SIGNER_PK;
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.readPotStage.mockResolvedValue("NONE");
  mocks.send.mockResolvedValue(TX_HASH);
  mocks.waitForSuccess.mockResolvedValue(undefined);
  mocks.requireRelayer.mockResolvedValue({ address: DEAD, send: mocks.send, waitForSuccess: mocks.waitForSuccess });
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("POST /api/claim { potId }", () => {
  it("401 without a token when privy is configured", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    const res = await post({ potId: POT_ID });
    expect(res.status).toBe(401);
    expect(mocks.readPot).not.toHaveBeenCalled();
  });

  it("400 without a token when privy is unconfigured", async () => {
    const res = await post({ potId: POT_ID });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("pot claims need a signed-in creator");
  });

  it("400 for a malformed potId before any chain read", async () => {
    signedIn();
    const res = await post({ potId: "0x12" }, "Bearer t");
    expect(res.status).toBe(400);
    expect(mocks.readPot).not.toHaveBeenCalled();
  });

  it("404 for an unknown pot", async () => {
    signedIn();
    mocks.readPot.mockRejectedValue(new PotNotIndexedError("no pot indexed"));
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(`unknown pot id ${POT_ID}`);
  });

  it("502 when the indexer read fails for any reason but a missing row", async () => {
    signedIn();
    mocks.readPot.mockRejectedValue(new Error("indexer HTTP 500 http://secret-host"));
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain("secret-host");
    expect(JSON.parse(text).error).toBe("could not read chain state — try again");
  });

  it("409 when the indexer says NONE but the chain says PROPOSED", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    mocks.readPotStage.mockResolvedValue("PROPOSED");
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("502 when the on-chain stage read fails", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    mocks.readPotStage.mockRejectedValue(new Error("rpc down"));
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(502);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("looks the pot up by its lowercased id", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    const mixed = `0x${"AB".repeat(32)}`;
    await post({ potId: mixed }, "Bearer t");
    expect(mocks.readPot).toHaveBeenCalledWith(mixed.toLowerCase());
    expect(mocks.readPotStage).toHaveBeenCalledWith(mixed.toLowerCase());
  });

  it("400 for a null body", async () => {
    expect((await post(null)).status).toBe(400);
  });

  it("409 for a settled pot", async () => {
    signedIn();
    mocks.readPot.mockResolvedValue({ pot: pot({ status: "CLAIMED" }), milestone: null });
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("this pot is already settled or expired");
  });

  it("409 while a milestone proposal is in flight", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    for (const s of ["PROPOSED", "RESOLVED", "REJECTED"]) {
      mocks.readPotStage.mockResolvedValue(s);
      const res = await post({ potId: POT_ID }, "Bearer t");
      expect(res.status).toBe(409);
      expect(((await res.json()) as { error: string }).error).toContain("settles through finalize and claim");
    }
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("403 when the account does not own the pot's handle", async () => {
    signedIn();
    mocks.readPot.mockResolvedValue({ pot: pot({ handleHash: handleHash("okkots", "bob") }), milestone: null });
    owner();
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("relays claimPot to the owner for a pot with no proposal", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    const res = await post({ potId: POT_ID, recipient: DEAD }, "Bearer t");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: TX_HASH, recipient: WALLET, mode: "privy" });
    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(ESCROW);
    const decoded = decodeFunctionData({ abi: potAbi, data: tx.data });
    expect(decoded.functionName).toBe("claimPot");
    const [id, auth] = decoded.args as unknown as [string, readonly [string, string, string, string, bigint]];
    expect(id).toBe(POT_ID);
    expect(auth[0]).toBe(POT_ID);
    expect(auth[1]).toBe(handleHash("okkots", "alice"));
    expect(auth[2].toLowerCase()).toBe(WALLET.toLowerCase());
    expect(auth[3]).toBe(MILESTONE);
    expect(mocks.waitForSuccess).toHaveBeenCalledWith(TX_HASH);
  });

  it("409s a DISPUTED pot without relaying (the bond belongs to the disputer)", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    mocks.readPotStage.mockResolvedValue("DISPUTED");
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toContain("disputed");
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.readPotStage.mockResolvedValue("NONE");
    expect((await post({ potId: POT_ID }, "Bearer t")).status).toBe(200);
  });

  it("returns a safe 500 without echoing raw relay errors", async () => {
    signedIn();
    owner();
    mocks.readPot.mockResolvedValue({ pot: pot(), milestone: null });
    mocks.send.mockRejectedValue(new Error(`boom ${SIGNER_PK}`));
    const res = await post({ potId: POT_ID }, "Bearer t");
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("ac0974");
  });
});
