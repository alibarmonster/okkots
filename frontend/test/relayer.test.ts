// Shared relayer tests: fails closed without RELAYER_PK or below the ETH floor.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendTransaction: vi.fn(), receipt: vi.fn(), walletConfigs: [] as unknown[] }));

vi.mock("viem", async (orig) => {
  const actual = await orig<typeof import("viem")>();
  return {
    ...actual,
    createWalletClient: (config: unknown) => {
      mocks.walletConfigs.push(config);
      return { sendTransaction: mocks.sendTransaction };
    },
    createPublicClient: () => ({ waitForTransactionReceipt: mocks.receipt }),
  };
});

import { nonceManager } from "viem";

import { RELAYER_MIN_BALANCE_WEI, requireRelayer, type Relayer } from "../lib/server/relayer";

const PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as `0x${string}`;
let saved: string | undefined;

beforeEach(() => {
  saved = process.env.RELAYER_PK;
  process.env.RELAYER_PK = PK;
  mocks.sendTransaction.mockReset().mockResolvedValue("0xabc");
});

afterEach(() => {
  if (saved === undefined) delete process.env.RELAYER_PK;
  else process.env.RELAYER_PK = saved;
});

describe("requireRelayer", () => {
  it("503 names RELAYER_PK when unset", async () => {
    delete process.env.RELAYER_PK;
    const res = await requireRelayer(async () => RELAYER_MIN_BALANCE_WEI);
    expect(res).toBeInstanceOf(Response);
    expect((res as Response).status).toBe(503);
    expect(((await (res as Response).json()) as { error: string }).error).toBe("relayer not configured: set RELAYER_PK");
  });

  it("503 when the balance is below 0.005 ETH", async () => {
    const res = await requireRelayer(async () => 4_999_999_999_999_999n);
    expect((res as Response).status).toBe(503);
    expect(((await (res as Response).json()) as { error: string }).error).toBe(
      "the relayer is low on gas — try again later",
    );
  });

  it("returns a relayer at exactly the floor", async () => {
    const res = await requireRelayer(async () => RELAYER_MIN_BALANCE_WEI);
    expect(res).not.toBeInstanceOf(Response);
    const relayer = res as Relayer;
    const to = `0x${"2".repeat(40)}` as `0x${string}`;
    await expect(relayer.send({ to, data: "0x1234" })).resolves.toBe("0xabc");
    expect(mocks.sendTransaction).toHaveBeenCalledWith(expect.objectContaining({ to, data: "0x1234" }));
  });

  it("signs from an account with a nonce manager so concurrent sends do not collide", async () => {
    mocks.walletConfigs.length = 0;
    await requireRelayer(async () => RELAYER_MIN_BALANCE_WEI);
    const { account } = mocks.walletConfigs[0] as { account: { nonceManager?: unknown } };
    expect(account.nonceManager).toBe(nonceManager);
  });

  it("503 JSON when the balance read rejects", async () => {
    const res = await requireRelayer(async () => {
      throw new Error(`rpc down ${PK}`);
    });
    expect((res as Response).status).toBe(503);
    const text = await (res as Response).text();
    expect(JSON.parse(text).error).toBe("relayer unavailable: could not read its balance");
    expect(text).not.toContain(PK);
  });

  it("503 JSON for a malformed RELAYER_PK without echoing it", async () => {
    process.env.RELAYER_PK = "0xnot-a-key";
    const res = await requireRelayer(async () => RELAYER_MIN_BALANCE_WEI);
    expect((res as Response).status).toBe(503);
    const text = await (res as Response).text();
    expect(JSON.parse(text).error).toContain("RELAYER_PK is not a valid private key");
    expect(text).not.toContain("0xnot-a-key");
  });

  it("waitForSuccess throws on a reverted receipt and resolves on success", async () => {
    const relayer = (await requireRelayer(async () => RELAYER_MIN_BALANCE_WEI)) as Relayer;
    mocks.receipt.mockResolvedValueOnce({ status: "reverted" });
    await expect(relayer.waitForSuccess("0xabc")).rejects.toThrow("transaction reverted");
    mocks.receipt.mockResolvedValueOnce({ status: "success" });
    await expect(relayer.waitForSuccess("0xabc")).resolves.toBeUndefined();
  });
});
