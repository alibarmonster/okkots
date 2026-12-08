// verifyAccount / setAccountMetadata tests with @privy-io/server-auth mocked.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  verifyAuthToken: vi.fn(),
  getUserById: vi.fn(),
  setCustomMetadata: vi.fn(),
}));
vi.mock("@privy-io/server-auth", () => ({
  PrivyClient: class {
    verifyAuthToken = mocks.verifyAuthToken;
    getUserById = mocks.getUserById;
    setCustomMetadata = mocks.setCustomMetadata;
  },
}));

import { setAccountMetadata, verifyAccount, type VerifiedAccount } from "../lib/server/privy-account";

const WALLET = "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266";
const KEYS = ["NEXT_PUBLIC_PRIVY_APP_ID", "PRIVY_APP_SECRET"] as const;
let saved: Record<string, string | undefined>;

function req(token?: string): Request {
  return new Request("http://localhost/x", { headers: token ? { authorization: `Bearer ${token}` } : {} });
}
async function errorOf(res: Response | VerifiedAccount): Promise<string> {
  return ((await (res as Response).json()) as { error: string }).error;
}

beforeEach(() => {
  saved = {};
  for (const k of KEYS) saved[k] = process.env[k];
  process.env.NEXT_PUBLIC_PRIVY_APP_ID = "app";
  process.env.PRIVY_APP_SECRET = "secret";
  mocks.verifyAuthToken.mockReset().mockResolvedValue({ userId: "did:privy:1" });
  mocks.getUserById.mockReset().mockResolvedValue({
    linkedAccounts: [
      { type: "email", address: "a@b.co" },
      { type: "wallet", walletClientType: "privy", address: WALLET },
    ],
  });
  mocks.setCustomMetadata.mockReset().mockResolvedValue({});
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("verifyAccount", () => {
  it("401 without a bearer", async () => {
    const res = await verifyAccount(req());
    expect((res as Response).status).toBe(401);
    expect(await errorOf(res)).toBe("sign in first: missing access token");
  });

  it("503 when unconfigured", async () => {
    delete process.env.PRIVY_APP_SECRET;
    const res = await verifyAccount(req("t"));
    expect((res as Response).status).toBe(503);
    expect(await errorOf(res)).toContain("PRIVY_APP_SECRET");
  });

  it("401 when verifyAuthToken rejects", async () => {
    mocks.verifyAuthToken.mockRejectedValue(new Error("expired"));
    const res = await verifyAccount(req("t"));
    expect((res as Response).status).toBe(401);
    expect(await errorOf(res)).toBe("invalid privy access token: expired");
  });

  it("403 with an email but no embedded wallet", async () => {
    mocks.getUserById.mockResolvedValue({ linkedAccounts: [{ type: "email", address: "a@b.co" }] });
    const res = await verifyAccount(req("t"));
    expect((res as Response).status).toBe(403);
    expect(await errorOf(res)).toBe("your account has no embedded wallet yet — try again in a moment");
  });

  it("returns the verified account, customMetadata defaulting to {}", async () => {
    const res = await verifyAccount(req("t"));
    expect(res).toEqual({ userId: "did:privy:1", wallet: WALLET, email: "a@b.co", customMetadata: {} });
    expect(mocks.verifyAuthToken).toHaveBeenCalledWith("t");
  });

  it("passes through existing customMetadata", async () => {
    mocks.getUserById.mockResolvedValue({
      linkedAccounts: [{ type: "wallet", walletClientType: "privy", address: WALLET }],
      customMetadata: { faucetAt: 5 },
    });
    const res = (await verifyAccount(req("t"))) as VerifiedAccount;
    expect(res.customMetadata).toEqual({ faucetAt: 5 });
  });
});

describe("setAccountMetadata", () => {
  it("forwards to setCustomMetadata", async () => {
    await setAccountMetadata("did:privy:1", { a: 1 });
    expect(mocks.setCustomMetadata).toHaveBeenCalledWith("did:privy:1", { a: 1 });
  });
});
