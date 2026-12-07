// POST /api/register with Privy, the relayer and chain reads mocked.
import { BaseError, decodeFunctionData, encodeErrorResult, parseAbi } from "viem";
import { privateKeyToAccount, signTypedData } from "viem/accounts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  readNameOf: vi.fn(),
  readOwnerOf: vi.fn(),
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
  readOwnerOf: mocks.readOwnerOf,
  readNamesNonce: mocks.readNamesNonce,
}));

import { POST } from "../app/api/register/route";
import { REGISTER_TYPES, namesAbi, namesDomain } from "../lib/names";

const OWNER_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const OTHER_PK = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const OWNER = privateKeyToAccount(OWNER_PK).address;
const NAMES = "0x00000000000000000000000000000000000000aa";
const ZERO = "0x0000000000000000000000000000000000000000";
const KEYS = ["NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET", "NEXT_PUBLIC_NAMES_ADDRESS", "NEXT_PUBLIC_CHAIN_ID"] as const;
let saved: Record<string, string | undefined>;

const DEADLINE = 4_000_000_000n;
const errorsAbi = parseAbi(["error SignatureExpired()", "error NameTaken()"]);

function revertError(errorName: "SignatureExpired" | "NameTaken"): Error {
  const cause = Object.assign(new BaseError("execution reverted"), {
    data: encodeErrorResult({ abi: errorsAbi, errorName }),
  });
  return new BaseError("estimateGas failed", { cause });
}

async function sign(pk: `0x${string}`, name: string, displayName: string, bio: string) {
  return signTypedData({
    privateKey: pk,
    domain: namesDomain(NAMES, 84532),
    types: REGISTER_TYPES,
    primaryType: "Register",
    message: { name, owner: OWNER, displayName, bio, nonce: 3n, deadline: DEADLINE },
  });
}

function req(body: unknown, token: string | null = "tok"): Request {
  return new Request("http://localhost/api/register", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function good(pk = OWNER_PK as `0x${string}`) {
  return { name: "kai", displayName: "Kai", bio: "hi", deadline: DEADLINE.toString(), signature: await sign(pk, "kai", "Kai", "hi") };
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
    linkedAccounts: [
      { type: "email", address: "kai@example.com" },
      { type: "wallet", walletClientType: "privy", address: OWNER },
    ],
  });
  mocks.readNameOf.mockReset().mockResolvedValue("");
  mocks.readOwnerOf.mockReset().mockResolvedValue(ZERO);
  mocks.readNamesNonce.mockReset().mockResolvedValue(3n);
  mocks.send.mockReset().mockResolvedValue("0xabc");
  mocks.waitForSuccess.mockReset().mockResolvedValue(undefined);
  mocks.requireRelayer.mockReset().mockResolvedValue({ send: mocks.send, waitForSuccess: mocks.waitForSuccess });
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("POST /api/register", () => {
  it("401 without a token", async () => {
    const res = await POST(req(await good(), null));
    expect(res.status).toBe(401);
  });

  it("400 for 'Al' and for the reserved 'dashboard'", async () => {
    for (const name of ["Al", "dashboard"]) {
      const res = await POST(req({ ...(await good()), name }));
      expect(res.status).toBe(400);
    }
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("409 when the account already has a name", async () => {
    mocks.readNameOf.mockResolvedValue("old");
    const res = await POST(req(await good()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("this account already has a username: old");
  });

  it("409 when the name is taken", async () => {
    mocks.readOwnerOf.mockResolvedValue(NAMES);
    const res = await POST(req(await good()));
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: string }).error).toBe("@kai is taken");
  });

  it("403 when another key signed", async () => {
    const res = await POST(req(await good(OTHER_PK)));
    expect(res.status).toBe(403);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("relays registerFor to the names contract with the verified wallet as owner", async () => {
    const body = await good();
    const res = await POST(req(body));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: "0xabc", name: "kai" });
    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(NAMES);
    const decoded = decodeFunctionData({ abi: namesAbi, data: tx.data });
    expect(decoded.functionName).toBe("registerFor");
    expect(decoded.args).toEqual(["kai", OWNER, "Kai", "hi", DEADLINE, body.signature]);
    expect(mocks.waitForSuccess).toHaveBeenCalledWith("0xabc");
  });

  it("passes the relayer's 503 through", async () => {
    mocks.requireRelayer.mockResolvedValue(new Response(JSON.stringify({ error: "relayer down" }), { status: 503 }));
    const res = await POST(req(await good()));
    expect(res.status).toBe(503);
  });

  it("500 when the transaction reverts", async () => {
    mocks.waitForSuccess.mockRejectedValue(new Error("transaction reverted"));
    const res = await POST(req(await good()));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe("registration failed: transaction reverted");
  });

  it("never echoes raw relayer errors", async () => {
    mocks.send.mockRejectedValue(new Error("secret 0xdeadbeef rpc detail"));
    const res = await POST(req(await good()));
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("deadbeef");
  });

  it("maps a decoded SignatureExpired revert to a clear message", async () => {
    mocks.send.mockRejectedValue(revertError("SignatureExpired"));
    const res = await POST(req(await good()));
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      "registration failed: the signature expired, try again",
    );
  });

  it("maps a lost registration race (NameTaken revert)", async () => {
    mocks.send.mockRejectedValue(revertError("NameTaken"));
    const res = await POST(req(await good()));
    expect(((await res.json()) as { error: string }).error).toBe("registration failed: that username is taken");
  });

  it("400 for an expired deadline before any chain call", async () => {
    const res = await POST(req({ ...(await good()), deadline: "1" }));
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe("the signature expired, try again");
    expect(mocks.readNameOf).not.toHaveBeenCalled();
  });
});
