import { describe, expect, it, vi } from "vitest";

import { sendGaslessGift, type GaslessGiftRequest } from "../lib/gasless-gift";
import type { TypedDataPayload } from "../lib/typed-data";
import { handleHash } from "../lib/voucher";

const donor = "0x00000000000000000000000000000000000000d0" as const;
const escrow = "0x00000000000000000000000000000000000000e5" as const;
const usdc = "0x00000000000000000000000000000000000000c1" as const;
const stock = "0x00000000000000000000000000000000000000a1" as const;
const hash = `0x${"ab".repeat(32)}` as const;

const req: GaslessGiftRequest = {
  donor,
  deposit: {
    token: stock,
    amount: 0n,
    platform: "okkots",
    handle: "alice",
    cardTheme: "classic",
    message: "hi",
    unlockTimestamp: 100n,
    expiryTimestamp: 200n,
    unlockType: 0,
    milestoneHash: `0x${"00".repeat(32)}`,
    maxCostBasisUSD: 0n,
  },
  swap: { tokenIn: usdc, amountIn: 5_000_000n, minStockOut: 1n, fee: 3000, deadline: 999n },
};

function deps(fetchImpl: typeof fetch) {
  return {
    escrow,
    chainId: 84532,
    readPermitMeta: vi.fn(async () => ({ name: "USD Coin", version: "2", nonce: 7n })),
    readDepositNonce: vi.fn(async () => 3n),
    fetch: fetchImpl,
  };
}

describe("sendGaslessGift", () => {
  it("signs the permit then SwapGiftAuth and posts /api/gift", async () => {
    const payloads: TypedDataPayload[] = [];
    const sign = vi.fn(async (p: TypedDataPayload) => {
      payloads.push(p);
      return `0x${(payloads.length === 1 ? "11" : "22").repeat(65)}` as `0x${string}`;
    });
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ txHash: hash }), { status: 200 }));
    const out = await sendGaslessGift(req, sign, deps(fetchMock as unknown as typeof fetch));
    expect(out).toBe(hash);
    expect(payloads[0].primaryType).toBe("Permit");
    expect(payloads[0].message).toMatchObject({ owner: donor, spender: escrow, value: "5000000", nonce: "7", deadline: "999" });
    expect(payloads[1].primaryType).toBe("SwapGiftAuth");
    expect(payloads[1].domain.chainId).toBe(84532);
    expect(payloads[1].message.handleHash).toBe(handleHash("okkots", "alice"));
    expect(payloads[1].message).toMatchObject({ donor, nonce: "3", deadline: "999" });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/gift");
    const body = JSON.parse(init.body as string);
    expect(body.donor).toBe(donor);
    expect(body.permitSig).toBe(`0x${"11".repeat(65)}`);
    expect(body.giftSig).toBe(`0x${"22".repeat(65)}`);
    expect(body.giftDeadline).toBe("999");
    expect(body.permitDeadline).toBe("999");
    expect(body.swap.amountIn).toBe("5000000");
  });

  it("throws the relay's error message", async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: "relayer unavailable" }), { status: 503 }));
    const sign = vi.fn(async () => `0x${"11".repeat(65)}` as `0x${string}`);
    await expect(sendGaslessGift(req, sign, deps(fetchMock as unknown as typeof fetch))).rejects.toThrow("relayer unavailable");
  });

  it("reports the HTTP status when the relay answers with a non-JSON body", async () => {
    const fetchMock = vi.fn(async () => new Response("<html>Bad Gateway</html>", { status: 502 }));
    const sign = vi.fn(async () => `0x${"11".repeat(65)}` as `0x${string}`);
    await expect(sendGaslessGift(req, sign, deps(fetchMock as unknown as typeof fetch))).rejects.toThrow(
      "gasless gift relay failed: HTTP 502",
    );
  });
});
