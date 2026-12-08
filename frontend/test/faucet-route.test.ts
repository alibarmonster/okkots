// POST /api/faucet with Privy (including setCustomMetadata), the relayer and chain mocked.
import { decodeFunctionData, parseAbi } from "viem";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  setCustomMetadata: vi.fn(),
  requireRelayer: vi.fn(),
  send: vi.fn(),
  waitForSuccess: vi.fn(),
  payToken: vi.fn(),
}));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    verifyAuthToken = mocks.verifyAuthToken;
    getUserById = mocks.getUserById;
    setCustomMetadata = mocks.setCustomMetadata;
  },
}));
vi.mock("../lib/chain", async (orig) => ({
  ...(await orig<typeof import("../lib/chain")>()),
  getPayTokenAddress: mocks.payToken,
}));
vi.mock("../lib/server/relayer", () => ({ requireRelayer: mocks.requireRelayer }));

import { POST } from "../app/api/faucet/route";

const WALLET = "0x70997970C51812dc3A010C7d01b50e0d17dc79C8";
const PAY_TOKEN = "0xddBEDD17760745C709085F97d3F3240531AD187a";
const KEYS = ["NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET"] as const;
let saved: Record<string, string | undefined>;
let metadata: Record<string, string | number | boolean>;

function req(token: string | null = "tok"): Request {
  return new Request("http://localhost/api/faucet", {
    method: "POST",
    headers: token ? { authorization: `Bearer ${token}` } : {},
  });
}

function setUser(customMetadata: Record<string, string | number | boolean>) {
  mocks.getUserById.mockResolvedValue({
    linkedAccounts: [
      { type: "email", address: "kai@example.com" },
      { type: "wallet", walletClientType: "privy", address: WALLET },
    ],
    customMetadata,
  });
}

beforeEach(() => {
  saved = {};
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app";
  process.env.PRIVY_APP_SECRET = "secret";
  mocks.payToken.mockReset().mockReturnValue(PAY_TOKEN);
  metadata = { theme: "dark" };
  mocks.verifyAuthToken.mockReset().mockResolvedValue({ userId: "did:privy:1" });
  setUser(metadata);
  mocks.setCustomMetadata.mockReset().mockResolvedValue(undefined);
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

describe("POST /api/faucet", () => {
  it("401 without a token", async () => {
    const res = await POST(req(null));
    expect(res.status).toBe(401);
  });

  it("409 when the flag is already set", async () => {
    setUser({ theme: "dark", okkotsFaucet: true });
    const res = await POST(req());
    expect(res.status).toBe(409);
    expect((await res.json()).error).toBe("test USDC was already sent to this account");
    expect(mocks.setCustomMetadata).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("sets the flag before minting 50 mockUSDC to the embedded wallet", async () => {
    const res = await POST(req());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ txHash: "0xabc", amount: "50000000" });
    expect(mocks.setCustomMetadata).toHaveBeenCalledTimes(1);
    expect(mocks.setCustomMetadata).toHaveBeenCalledWith("did:privy:1", { theme: "dark", okkotsFaucet: true });
    expect(mocks.setCustomMetadata.mock.invocationCallOrder[0]).toBeLessThan(mocks.send.mock.invocationCallOrder[0]);
    const tx = mocks.send.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to).toBe(PAY_TOKEN);
    const decoded = decodeFunctionData({ abi: parseAbi(["function mint(address to, uint256 amount)"]), data: tx.data });
    expect(decoded.functionName).toBe("mint");
    expect((decoded.args[0] as string).toLowerCase()).toBe(WALLET.toLowerCase());
    expect(decoded.args[1]).toBe(50_000_000n);
  });

  it("clears the flag and keeps other metadata when the mint fails", async () => {
    mocks.send.mockRejectedValue(new Error("rpc timeout secret-detail"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret-detail");
    expect(mocks.setCustomMetadata).toHaveBeenCalledTimes(2);
    expect(mocks.setCustomMetadata).toHaveBeenLastCalledWith("did:privy:1", { theme: "dark" });
  });

  it("clears the flag when the mint reverts", async () => {
    mocks.waitForSuccess.mockRejectedValue(new Error("transaction reverted"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect((await res.json()).error).toBe("faucet mint failed: transaction reverted");
    expect(mocks.setCustomMetadata).toHaveBeenLastCalledWith("did:privy:1", { theme: "dark" });
  });

  it("keeps the flag when the receipt wait fails ambiguously", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.waitForSuccess.mockRejectedValue(new Error("receipt timeout secret-detail"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain("secret-detail");
    expect(mocks.setCustomMetadata).toHaveBeenCalledTimes(1);
    expect(mocks.setCustomMetadata).toHaveBeenCalledWith("did:privy:1", { theme: "dark", okkotsFaucet: true });
    expect(log).toHaveBeenCalledWith(expect.stringContaining("did:privy:1"));
    log.mockRestore();
  });

  it("logs the user id when clearing the flag fails", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.send.mockRejectedValue(new Error("boom"));
    mocks.setCustomMetadata.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("privy down"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("did:privy:1"));
    log.mockRestore();
  });

  it("500 without minting when the flag cannot be set", async () => {
    mocks.setCustomMetadata.mockRejectedValue(new Error("privy down"));
    const res = await POST(req());
    expect(res.status).toBe(500);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("503 when the pay token is not configured, flag untouched", async () => {
    mocks.payToken.mockReturnValue(undefined);
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toBe("pay token not configured: set NEXT_PUBLIC_PAY_TOKEN_ADDRESS");
    expect(mocks.setCustomMetadata).not.toHaveBeenCalled();
  });

  it("a concurrent second call gets 409 while the first is in flight", async () => {
    let release!: (hash: string) => void;
    mocks.send.mockReturnValue(new Promise((r) => (release = r)));
    const first = POST(req());
    await vi.waitFor(() => expect(mocks.send).toHaveBeenCalled());
    const second = await POST(req());
    expect(second.status).toBe(409);
    release("0xabc");
    expect((await first).status).toBe(200);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("low relayer gas answers 503 and never sets the flag", async () => {
    mocks.requireRelayer.mockResolvedValue(
      new Response(JSON.stringify({ error: "the relayer is low on gas — try again later" }), { status: 503 }),
    );
    const res = await POST(req());
    expect(res.status).toBe(503);
    expect(mocks.setCustomMetadata).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
