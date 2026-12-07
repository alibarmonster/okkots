// Claim-route tests. The privy path relays claimGift to the on-chain
// username owner's embedded wallet (never a body recipient); the dev path
// still signs a voucher when privy is unconfigured, and is refused with
// 401 when privy is configured. Privy, chain reads and the relayer are
// mocked, so these tests never touch the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { decodeFunctionData, getFunctionSelector, parseAbi, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  readNameOf: vi.fn(),
  readOwnerOf: vi.fn(),
}));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    verifyAuthToken = mocks.verifyAuthToken;
    getUserById = mocks.getUserById;
  },
}));
vi.mock("../lib/server/relayer", () => ({ requireRelayer: mocks.requireRelayer }));
vi.mock("../lib/names", async (orig) => {
  const actual = await orig<typeof import("../lib/names")>();
  return { ...actual, readNameOf: mocks.readNameOf, readOwnerOf: mocks.readOwnerOf };
});

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readGift: vi.fn() };
});

import { GiftStatus, UnlockType, readGift, type Gift } from "../lib/escrow";
import { CLAIM_TYPES, MILESTONE_TYPES, eip712Domain, handleHash } from "../lib/voucher";

import { POST } from "../app/api/claim/route";

const { verifyAuthToken, getUserById, readNameOf, readOwnerOf } = mocks;

const SIGNER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as `0x${string}`;
const RECIPIENT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const GIFT_ID = "0x1111111111111111111111111111111111111111111111111111111111111111" as `0x${string}`;
const ESCROW = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const TX_HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
const ENV_KEYS = [
  "SIGNER_PK",
  "NEXT_PUBLIC_ESCROW_ADDRESS",
  "NEXT_PUBLIC_CHAIN_ID",
  "NEXT_PUBLIC_BUILDER_CODE",
  "NEXT_PUBLIC_PRIVY_APP_ID",
  "PRIVY_APP_SECRET",
] as const;
const claimAbi = parseAbi([
  "function claimGift((bytes32,bytes32,address,uint256),bytes)",
  "function claimMilestoneGift((bytes32,bytes32,address,bytes32,uint256),bytes)",
]);

/** Configures privy and a verified user whose embedded wallet is RECIPIENT. */
function signedIn(): void {
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
  process.env.PRIVY_APP_SECRET = "app-secret";
  verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
  getUserById.mockResolvedValue({
    linkedAccounts: [{ type: "wallet", walletClientType: "privy", address: RECIPIENT }],
  });
}

let savedEnv: Record<string, string | undefined>;

/** One stored gift, owned by (platform, handle) unless overridden. */
function gift(platform: string, handle: string, over: Partial<Gift> = {}): Gift {
  return {
    sender: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
    token: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    amount: 10n ** 18n,
    costBasisUSD: 100n,
    priceUpdatedAt: 0n,
    unlockTimestamp: 0n,
    expiryTimestamp: 9999999999n,
    unlockType: UnlockType.TIME,
    status: GiftStatus.PENDING,
    milestoneHash: "0x" as `0x${string}`,
    handleHash: handleHash(platform, handle),
    platform,
    handle,
    cardTheme: "paper",
    message: "gm",
    ...over,
  };
}

function post(body: unknown, authorization?: string): Promise<Response> {
  const headers: Record<string, string> = { "content-type": "application/json" };
  if (authorization) headers.authorization = authorization;
  return POST(new Request("http://localhost/api/claim", { method: "POST", headers, body: JSON.stringify(body) }));
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.SIGNER_PK = SIGNER_PK;
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  for (const m of [verifyAuthToken, getUserById, readNameOf, readOwnerOf, mocks.send, mocks.waitForSuccess, mocks.requireRelayer]) {
    m.mockReset();
  }
  mocks.send.mockResolvedValue(TX_HASH);
  mocks.waitForSuccess.mockResolvedValue(undefined);
  mocks.requireRelayer.mockResolvedValue({ address: DEAD, send: mocks.send, waitForSuccess: mocks.waitForSuccess });
});

describe("POST /api/claim", () => {
  it("still signs in dev mode and reports it", async () => {
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mode: string; signature: `0x${string}` };
    expect(body.mode).toBe("dev");
    expect(body.signature).toMatch(/^0x[0-9a-f]{130}$/);
  });

  it("rejects a dev mismatch with 403", async () => {
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "mallory", recipient: RECIPIENT });
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("does not own gift");
  });

  it("refuses the dev path when privy is configured", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT });
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toBe("sign in to claim");
    expect(readGift).not.toHaveBeenCalled();
  });

  it("503s every claim request when only the public privy id is set", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const dev = { giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT };
    for (const [body, auth] of [[dev, undefined], [dev, "Bearer t"], [{ potId: GIFT_ID }, "Bearer t"]] as const) {
      const res = await post(body, auth);
      expect(res.status).toBe(503);
      expect(((await res.json()) as { error: string }).error).toBe("privy misconfigured");
    }
    expect(readGift).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("503s when only the privy secret is set", async () => {
    process.env.PRIVY_APP_SECRET = "app-secret";
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT });
    expect(res.status).toBe(503);
    expect(readGift).not.toHaveBeenCalled();
  });

  it("refuses the dev path on Base mainnet even with privy unset", async () => {
    process.env.NEXT_PUBLIC_CHAIN_ID = "8453";
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT });
    expect(res.status).toBe(503);
    expect(readGift).not.toHaveBeenCalled();
  });

  it("400 for a malformed giftId before any chain read", async () => {
    signedIn();
    const res = await post({ giftId: "0x1234" }, "Bearer t");
    expect(res.status).toBe(400);
    expect(readGift).not.toHaveBeenCalled();
  });

  it("502 with a fixed message when a chain read fails", async () => {
    signedIn();
    vi.mocked(readGift).mockRejectedValue(new Error("rpc http://secret-rpc.example down"));
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(502);
    const text = await res.text();
    expect(text).not.toContain("secret-rpc");
    expect(JSON.parse(text).error).toBe("could not read chain state — try again");
  });

  it("dev signing failure returns a fixed message, never the signer error", async () => {
    process.env.SIGNER_PK = "0xnot-a-key";
    vi.mocked(readGift).mockResolvedValue(gift("twitch", "alice"));
    const res = await post({ giftId: GIFT_ID, platform: "twitch", handle: "alice", recipient: RECIPIENT });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("voucher signing failed");
  });

  it("answers a token with 503 when privy is unconfigured", async () => {
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice"));
    const res = await post({ giftId: GIFT_ID }, "Bearer some-token");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("NEXT_PUBLIC_PRIVY_APP_ID");
    expect(body.error).toContain("PRIVY_APP_SECRET");
    expect(verifyAuthToken).not.toHaveBeenCalled();
  });

  it("answers an invalid token with 401", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    verifyAuthToken.mockRejectedValue(new Error("jwt expired"));
    const res = await post({ giftId: GIFT_ID }, "Bearer bad-token");
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: string }).error).toContain("invalid privy access token");
  });

  it("403 when the signed-in account has no username", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice"));
    readNameOf.mockResolvedValue("");
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("403 when the account's username does not own the gift", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice"));
    readNameOf.mockResolvedValue("bob");
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("404 for an unknown gift", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice", { sender: `0x${"0".repeat(40)}` }));
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(404);
  });

  it("409 for an already claimed gift, without relaying", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice", { status: GiftStatus.CLAIMED }));
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("this gift was already claimed or refunded");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("409 for an expired claim window and a locked time gift", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice", { expiryTimestamp: 1n }));
    const expired = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(expired.status).toBe(409);
    expect(((await expired.json()) as { error: string }).error).toBe("the claim window for this gift has closed");
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice", { unlockTimestamp: 9999999990n }));
    const locked = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(locked.status).toBe(409);
    expect(((await locked.json()) as { error: string }).error).toContain("this gift unlocks at ");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("relays claimGift to the owner's embedded wallet, ignoring the body recipient", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice"));
    readNameOf.mockResolvedValue("alice");
    readOwnerOf.mockResolvedValue(RECIPIENT);
    const res = await post({ giftId: GIFT_ID, recipient: DEAD }, "Bearer t");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { txHash: string; recipient: string; mode: string };
    expect(body.txHash).toBe(TX_HASH);
    expect(body.recipient).toBe(RECIPIENT);
    expect(body.mode).toBe("privy");

    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(ESCROW);
    const decoded = decodeFunctionData({ abi: claimAbi, data: tx.data });
    expect(decoded.functionName).toBe("claimGift");
    const [auth, signature] = decoded.args as [readonly [`0x${string}`, `0x${string}`, `0x${string}`, bigint], `0x${string}`];
    expect(auth[0]).toBe(GIFT_ID);
    expect(auth[1]).toBe(handleHash("okkots", "alice"));
    expect(auth[2].toLowerCase()).toBe(RECIPIENT.toLowerCase());
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(ESCROW, 84532),
      types: CLAIM_TYPES,
      primaryType: "ClaimAuth",
      message: { giftId: auth[0], handleHash: auth[1], recipient: auth[2], deadline: auth[3] },
      signature,
    });
    expect(signer).toBe(privateKeyToAccount(SIGNER_PK).address);
    expect(mocks.waitForSuccess).toHaveBeenCalledWith(TX_HASH);
  });

  it("relays claimMilestoneGift for a milestone gift", async () => {
    signedIn();
    const milestoneHash = `0x${"22".repeat(32)}` as `0x${string}`;
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice", { unlockType: UnlockType.MILESTONE, milestoneHash }));
    readNameOf.mockResolvedValue("alice");
    readOwnerOf.mockResolvedValue(RECIPIENT);
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(200);
    const tx = mocks.send.mock.calls[0][0] as { data: `0x${string}` };
    expect(tx.data.slice(0, 10)).toBe(getFunctionSelector("claimMilestoneGift((bytes32,bytes32,address,bytes32,uint256),bytes)"));
    const decoded = decodeFunctionData({ abi: claimAbi, data: tx.data });
    const [auth, signature] = decoded.args as [readonly [`0x${string}`, `0x${string}`, `0x${string}`, `0x${string}`, bigint], `0x${string}`];
    expect(auth[3]).toBe(milestoneHash);
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(ESCROW, 84532),
      types: MILESTONE_TYPES,
      primaryType: "MilestoneClaimAuth",
      message: { giftId: auth[0], handleHash: auth[1], recipient: auth[2], milestoneHash: auth[3], deadline: auth[4] },
      signature,
    });
    expect(signer).toBe(privateKeyToAccount(SIGNER_PK).address);
  });

  it("returns a safe 500 without echoing raw relay errors", async () => {
    signedIn();
    vi.mocked(readGift).mockResolvedValue(gift("okkots", "alice"));
    readNameOf.mockResolvedValue("alice");
    readOwnerOf.mockResolvedValue(RECIPIENT);
    mocks.send.mockRejectedValue(new Error("boom 0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80"));
    const res = await post({ giftId: GIFT_ID }, "Bearer t");
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("claim failed");
    expect(text).not.toContain("0xac0974");
  });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  vi.clearAllMocks();
});
