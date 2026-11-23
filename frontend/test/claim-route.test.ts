// Task A claim-route tests: two identity paths. The dev path still signs
// when the fields hash to the gift's handleHash; a token-authenticated
// request gets 503 while Privy is unconfigured (no silent downgrade),
// 403 when the verified handle hash does not own the gift, and 200 with
// a signature in full privy mode. The server-auth verifier is mocked —
// these tests never touch the network.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Hoisted mocks: the real module throws in jsdom ("cannot be used in a
// browser environment"), so every import of @privy-io/server-auth gets
// the faked client below.
const mocks = vi.hoisted(() => ({ verifyAuthToken: vi.fn(), getUserById: vi.fn() }));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    verifyAuthToken = mocks.verifyAuthToken;
    getUserById = mocks.getUserById;
  },
}));

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readGift: vi.fn() };
});

import { GiftStatus, UnlockType, readGift, type Gift } from "../lib/escrow";
import { handleHash } from "../lib/voucher";

import { POST } from "../app/api/claim/route";

const { verifyAuthToken, getUserById } = mocks;

const SIGNER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as `0x${string}`;
const RECIPIENT = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const GIFT_ID = "0x1111111111111111111111111111111111111111111111111111111111111111" as `0x${string}`;
const ENV_KEYS = ["SIGNER_PK", "NEXT_PUBLIC_ESCROW_ADDRESS", "NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET"] as const;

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
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
  verifyAuthToken.mockReset();
  getUserById.mockReset();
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

  it("answers a token with 503 when privy is unconfigured", async () => {
    vi.mocked(readGift).mockResolvedValue(gift("x", "alice"));
    const res = await post({ giftId: GIFT_ID, recipient: RECIPIENT }, "Bearer some-token");
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("NEXT_PUBLIC_PRIVY_APP_ID");
    expect(body.error).toContain("PRIVY_APP_SECRET");
    expect(verifyAuthToken).not.toHaveBeenCalled();
  });

  it("rejects a token whose handle hash does not own the gift with 403", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    vi.mocked(readGift).mockResolvedValue(gift("x", "alice"));
    verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
    getUserById.mockResolvedValue({
      linkedAccounts: [{ type: "twitter_oauth", username: "mallory" }],
    });
    const res = await post({ giftId: GIFT_ID, recipient: RECIPIENT }, "Bearer some-token");
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("does not own gift");
  });

  it("signs in privy mode, ignoring the body's identity", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    vi.mocked(readGift).mockResolvedValue(gift("x", "alice"));
    verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
    getUserById.mockResolvedValue({
      linkedAccounts: [
        { type: "twitter_oauth", username: "alice" },
        { type: "wallet", walletClientType: "privy", address: RECIPIENT },
      ],
    });
    const res = await post(
      { giftId: GIFT_ID, recipient: RECIPIENT, platform: "twitch", handle: "mallory" },
      "Bearer some-token",
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { mode: string; signature: `0x${string}` };
    expect(body.mode).toBe("privy");
    expect(body.signature).toMatch(/^0x[0-9a-f]{130}$/);
    expect(verifyAuthToken).toHaveBeenCalledWith("some-token");
  });

  it("rejects a recipient that is not the verified wallet", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    vi.mocked(readGift).mockResolvedValue(gift("x", "alice"));
    verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
    getUserById.mockResolvedValue({
      linkedAccounts: [
        { type: "twitter_oauth", username: "alice" },
        { type: "wallet", walletClientType: "privy", address: RECIPIENT },
      ],
    });
    const other = "0x90F79bf6EB2c425879Ab02B8332f683f0C2d63f2";
    const res = await post({ giftId: GIFT_ID, recipient: other }, "Bearer some-token");
    expect(res.status).toBe(403);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("wallet privy verified");
  });

  it("answers an invalid token with 401", async () => {
    process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
    process.env.PRIVY_APP_SECRET = "app-secret";
    vi.mocked(readGift).mockResolvedValue(gift("x", "alice"));
    verifyAuthToken.mockRejectedValue(new Error("jwt expired"));
    const res = await post({ giftId: GIFT_ID, recipient: RECIPIENT }, "Bearer bad-token");
    expect(res.status).toBe(401);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("invalid privy access token");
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
