// Shared relayer tests: fails closed without RELAYER_PK or below the ETH floor.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ sendTransaction: vi.fn() }));

vi.mock("viem", async (orig) => {
  const actual = await orig<typeof import("viem")>();
  return { ...actual, createWalletClient: () => ({ sendTransaction: mocks.sendTransaction }) };
});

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
});
