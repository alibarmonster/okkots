// POST /api/wishlist: signs a WishlistAuth for the caller's username and
// relays setStockWishlist. Privy, name reads, the stock list and the
// relayer are mocked.
import { decodeFunctionData, parseAbi, recoverTypedDataAddress } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  readNameOf: vi.fn(),
}));
const AAPLT = "0x132E7Db4957174270A4f6f3201cB5857B085970A";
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
}));
vi.mock("../lib/registry", async (orig) => ({
  ...(await orig<typeof import("../lib/registry")>()),
  getFeaturedStocks: () => [{ symbol: "AAPLt", name: "Apple · Test", address: AAPLT }],
}));

import { POST } from "../app/api/wishlist/route";
import { WISHLIST_TYPES, eip712Domain, handleHash } from "../lib/voucher";

const SIGNER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const WALLET = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const DEAD = "0x000000000000000000000000000000000000dEaD";
const ESCROW = "0x5FbDB2315678afecb367f032d93F642f64180aa3";
const ZERO = "0x0000000000000000000000000000000000000000";
const TX_HASH = `0x${"ab".repeat(32)}` as `0x${string}`;
const KEYS = ["SIGNER_PK", "NEXT_PUBLIC_ESCROW_ADDRESS", "NEXT_PUBLIC_CHAIN_ID", "NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET"] as const;
const wishAbi = parseAbi(["function setStockWishlist((bytes32,address,uint256),bytes)"]);
let saved: Record<string, string | undefined>;

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/wishlist", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer t" },
      body: JSON.stringify(body),
    }),
  );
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
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app-id";
  process.env.PRIVY_APP_SECRET = "app-secret";
  for (const m of Object.values(mocks)) m.mockReset();
  mocks.verifyAuthToken.mockResolvedValue({ userId: "did:privy:user-1" });
  mocks.getUserById.mockResolvedValue({
    linkedAccounts: [{ type: "wallet", walletClientType: "privy", address: WALLET }],
  });
  mocks.readNameOf.mockResolvedValue("alice");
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

describe("POST /api/wishlist", () => {
  it("400 for a null body", async () => {
    expect((await post(null)).status).toBe(400);
  });

  it("403 without a username", async () => {
    mocks.readNameOf.mockResolvedValue("");
    const res = await post({ token: AAPLT });
    expect(res.status).toBe(403);
    expect(((await res.json()) as { error: string }).error).toBe("this account has no okkots username yet");
  });

  it("400 for an unknown stock", async () => {
    const res = await post({ token: DEAD });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("unknown stock");
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("relays setStockWishlist for the caller's username and a listed stock", async () => {
    const res = await post({ token: AAPLT.toLowerCase() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: TX_HASH });
    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(ESCROW);
    const decoded = decodeFunctionData({ abi: wishAbi, data: tx.data });
    const [auth, signature] = decoded.args as [readonly [`0x${string}`, `0x${string}`, bigint], `0x${string}`];
    expect(auth[0]).toBe(handleHash("okkots", "alice"));
    expect(auth[1].toLowerCase()).toBe(AAPLT.toLowerCase());
    const signer = await recoverTypedDataAddress({
      domain: eip712Domain(ESCROW, 84532),
      types: WISHLIST_TYPES,
      primaryType: "WishlistAuth",
      message: { handleHash: auth[0], token: auth[1], deadline: auth[2] },
      signature,
    });
    expect(signer).toBe(privateKeyToAccount(SIGNER_PK).address);
    expect(mocks.waitForSuccess).toHaveBeenCalledWith(TX_HASH);
  });

  it("accepts the zero address to clear the wishlist", async () => {
    const res = await post({ token: ZERO });
    expect(res.status).toBe(200);
    const tx = mocks.send.mock.calls[0][0] as { data: `0x${string}` };
    const [auth] = decodeFunctionData({ abi: wishAbi, data: tx.data }).args as unknown as [readonly [string, string, bigint]];
    expect(auth[1]).toBe(ZERO);
  });

  it("503 when SIGNER_PK is unset", async () => {
    delete process.env.SIGNER_PK;
    expect((await post({ token: AAPLT })).status).toBe(503);
  });

  it("returns a safe 500 without echoing raw relay errors", async () => {
    mocks.send.mockRejectedValue(new Error(`boom ${SIGNER_PK}`));
    const res = await post({ token: AAPLT });
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("ac0974");
  });
});
