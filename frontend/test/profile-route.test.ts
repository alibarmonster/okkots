// POST /api/profile with Privy, the relayer and chain reads mocked.
import { decodeFunctionData } from "viem";
import { privateKeyToAccount, signTypedData } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  readNameOf: vi.fn(),
  readNamesNonce: vi.fn(),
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
  readNamesNonce: mocks.readNamesNonce,
}));

import { POST } from "../app/api/profile/route";
import { SET_PROFILE_TYPES, namesAbi, namesDomain } from "../lib/names";

const OWNER_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OTHER_PK = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const OWNER = privateKeyToAccount(OWNER_PK).address;
const NAMES = "0x00000000000000000000000000000000000000aa";
const KEYS = ["NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET", "NEXT_PUBLIC_NAMES_ADDRESS", "NEXT_PUBLIC_CHAIN_ID"] as const;
let saved: Record<string, string | undefined>;
const DEADLINE = 4_000_000_000n;

async function sign(pk: `0x${string}`, displayName: string, bio: string) {
  return signTypedData({
    privateKey: pk,
    domain: namesDomain(NAMES, 84532),
    types: SET_PROFILE_TYPES,
    primaryType: "SetProfile",
    message: { name: "kai", displayName, bio, nonce: 5n, deadline: DEADLINE },
  });
}

function req(body: unknown): Request {
  return new Request("http://localhost/api/profile", {
    method: "POST",
    headers: { authorization: "Bearer tok" },
    body: JSON.stringify(body),
  });
}

async function good(pk = OWNER_PK as `0x${string}`) {
  return { displayName: "Kai K", bio: "new bio", deadline: DEADLINE.toString(), signature: await sign(pk, "Kai K", "new bio") };
}

beforeEach(() => {
  saved = {};
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app";
  process.env.PRIVY_APP_SECRET = "secret";
  process.env.NEXT_PUBLIC_NAMES_ADDRESS = NAMES;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  mocks.verifyAuthToken.mockReset().mockResolvedValue({ userId: "did:privy:1" });
  mocks.getUserById.mockReset().mockResolvedValue({
    linkedAccounts: [{ type: "wallet", walletClientType: "privy", address: OWNER }],
  });
  mocks.readNameOf.mockReset().mockResolvedValue("kai");
  mocks.readNamesNonce.mockReset().mockResolvedValue(5n);
  mocks.send.mockReset().mockResolvedValue("0xdef");
  mocks.waitForSuccess.mockReset().mockResolvedValue(undefined);
  mocks.requireRelayer.mockReset().mockResolvedValue({ send: mocks.send, waitForSuccess: mocks.waitForSuccess });
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("POST /api/profile", () => {
  it("409 without a name", async () => {
    mocks.readNameOf.mockResolvedValue("");
    const res = await POST(req(await good()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("register a username first");
  });

  it("403 for the wrong signer", async () => {
    const res = await POST(req(await good(OTHER_PK)));
    expect(res.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("relays setProfileFor(name, displayName, bio, deadline, signature)", async () => {
    const body = await good();
    const res = await POST(req(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: "0xdef" });
    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(NAMES);
    const decoded = decodeFunctionData({ abi: namesAbi, data: tx.data });
    expect(decoded.functionName).toBe("setProfileFor");
    expect(decoded.args).toEqual(["kai", "Kai K", "new bio", DEADLINE, body.signature]);
    expect(mocks.waitForSuccess).toHaveBeenCalledWith("0xdef");
  });

  it("400 for a 161-byte bio", async () => {
    const res = await POST(req({ ...(await good()), bio: "x".repeat(161) }));
    expect(res.status).toBe(400);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("500 without leaking raw error text", async () => {
    mocks.send.mockRejectedValue(new Error("secret 0xdeadbeef rpc detail"));
    const res = await POST(req(await good()));
    expect(res.status).toBe(500);
    const text = JSON.stringify(await res.json());
    expect(text).toContain("profile update failed");
    expect(text).not.toContain("deadbeef");
  });

  it("400 for an expired deadline before any chain call", async () => {
    const res = await POST(req({ ...(await good()), deadline: "1" }));
    expect(res.status).toBe(400);
    expect(mocks.readNameOf).not.toHaveBeenCalled();
  });
});
