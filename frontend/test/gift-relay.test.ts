// F10 gasless gift relay route tests: verifies that POST /api/gift fails
// closed when unconfigured (503), rejects malformed bodies/signatures (400),
// refuses tampered donor intent (403), and relays valid permit + donor
// voucher payloads to createGiftWithSwapPermit with the Builder Code suffix.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BaseError, decodeFunctionData, encodeErrorResult, getFunctionSelector, parseAbi } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const mocks = vi.hoisted(() => ({
  sendTransaction: vi.fn(),
  readDepositNonce: vi.fn(),
  requireRelayer: vi.fn(),
}));

vi.mock("../lib/server/relayer", () => ({ requireRelayer: mocks.requireRelayer }));

vi.mock("../lib/escrow", async (orig) => {
  const actual = await orig<typeof import("../lib/escrow")>();
  return { ...actual, readDepositNonce: mocks.readDepositNonce };
});

import { POST } from "../app/api/gift/route";
import { eip712Domain, handleHash, SWAP_GIFT_TYPES } from "../lib/voucher";

const RELAYER_PK = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80" as `0x${string}`;
const DONOR_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as `0x${string}`;
const OTHER_PK = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as `0x${string}`;
const ESCROW = `0x${"1".repeat(40)}` as `0x${string}`;
const STOCK = `0x${"a".repeat(40)}` as `0x${string}`;
const USDC = `0x${"3".repeat(40)}` as `0x${string}`;
const ZERO_BYTES32 = `0x${"0".repeat(64)}` as `0x${string}`;
const DUMMY_PERMIT_SIG = `0x${"ab".repeat(64)}1b` as `0x${string}`;

const createWithSwapPermitAbi = parseAbi([
  "function createGiftWithSwapPermit((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256),address,uint256,uint256,bytes,bytes) returns (bytes32 giftId)",
]);

const ENV_KEYS = ["RELAYER_PK", "NEXT_PUBLIC_ESCROW_ADDRESS", "NEXT_PUBLIC_CHAIN_ID", "NEXT_PUBLIC_BUILDER_CODE"] as const;
let savedEnv: Record<string, string | undefined>;

async function buildPayload(signerPk: `0x${string}` = DONOR_PK, nonce = 0n) {
  const donor = privateKeyToAccount(DONOR_PK).address;
  const signer = privateKeyToAccount(signerPk);
  const now = BigInt(Math.floor(Date.now() / 1000));
  const deadline = now + 120n;
  const deposit = {
    token: STOCK,
    amount: "0",
    platform: "x",
    handle: "streamer",
    cardTheme: "stonks",
    message: "gm",
    unlockTimestamp: now.toString(),
    expiryTimestamp: (now + 604800n).toString(),
    unlockType: 0,
    milestoneHash: ZERO_BYTES32,
    maxCostBasisUSD: "0",
  };
  const swap = {
    tokenIn: USDC,
    amountIn: "25000000",
    minStockOut: "99000000",
    fee: 3000,
    deadline: deadline.toString(),
  };
  const giftSig = await signer.signTypedData({
    domain: eip712Domain(ESCROW, 84532),
    types: SWAP_GIFT_TYPES,
    primaryType: "SwapGiftAuth",
    message: {
      donor,
      stockToken: STOCK,
      payToken: USDC,
      payAmount: 25_000_000n,
      minStockOut: 99_000_000n,
      handleHash: handleHash("x", "streamer"),
      platform: "x",
      handle: "streamer",
      cardTheme: "stonks",
      message: "gm",
      unlockTimestamp: now,
      expiryTimestamp: now + 604800n,
      unlockType: 0,
      milestoneHash: ZERO_BYTES32,
      nonce,
      deadline,
    },
  });
  return {
    deposit,
    swap,
    donor,
    giftDeadline: deadline.toString(),
    permitDeadline: deadline.toString(),
    permitSig: DUMMY_PERMIT_SIG,
    giftSig,
  };
}

function post(body: unknown): Promise<Response> {
  return POST(
    new Request("http://localhost/api/gift", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: typeof body === "string" ? body : JSON.stringify(body),
    }),
  );
}

beforeEach(() => {
  savedEnv = {};
  for (const key of ENV_KEYS) {
    savedEnv[key] = process.env[key];
    delete process.env[key];
  }
  process.env.RELAYER_PK = RELAYER_PK;
  process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
  process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  mocks.readDepositNonce.mockReset().mockResolvedValue(0n);
  mocks.sendTransaction.mockReset().mockResolvedValue("0xfeedface");
  mocks.requireRelayer.mockReset().mockResolvedValue({
    address: privateKeyToAccount(RELAYER_PK).address,
    send: mocks.sendTransaction,
    waitForSuccess: vi.fn(),
  });
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const val = savedEnv[key];
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
});

describe("POST /api/gift", () => {
  it("fails closed with 503 when RELAYER_PK is unset", async () => {
    mocks.requireRelayer.mockResolvedValue(
      new Response(JSON.stringify({ error: "relayer not configured: set RELAYER_PK" }), { status: 503 }),
    );
    const res = await post(await buildPayload());
    expect(res.status).toBe(503);
    expect((await res.json()).error).toContain("RELAYER_PK");
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects invalid JSON and malformed signatures with 400", async () => {
    const badJson = await post("not json");
    expect(badJson.status).toBe(400);

    const payload = await buildPayload();
    const badSig = await post({ ...payload, permitSig: "0x1234" });
    expect(badSig.status).toBe(400);
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("rejects tampered donor intent or wrong signer with 403", async () => {
    const payload = await buildPayload();
    const tampered = await post({
      ...payload,
      deposit: { ...payload.deposit, handle: "imposter" },
    });
    expect(tampered.status).toBe(403);

    const wrongSigner = await post(await buildPayload(OTHER_PK));
    expect(wrongSigner.status).toBe(403);
    expect(mocks.sendTransaction).not.toHaveBeenCalled();
  });

  it("maps a decoded escrow revert to a clear message", async () => {
    const abi = parseAbi(["error TokenNotApproved()"]);
    const cause = Object.assign(new BaseError("execution reverted"), {
      data: encodeErrorResult({ abi, errorName: "TokenNotApproved" }),
    });
    mocks.sendTransaction.mockRejectedValue(new BaseError("estimateGas failed", { cause }));
    const res = await post(await buildPayload());
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      "gasless gift relay failed: that token is not approved for gifts",
    );
  });

  it("never echoes a raw relay error", async () => {
    mocks.sendTransaction.mockRejectedValue(new Error(`boom ${RELAYER_PK} http://secret-rpc.example`));
    const res = await post(await buildPayload());
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("ac0974");
    expect(text).not.toContain("secret-rpc");
    expect(JSON.parse(text).error).toBe("gasless gift relay failed: the transaction could not be sent");
  });

  it("relays a valid permit gift with createGiftWithSwapPermit and Builder Code suffix", async () => {
    process.env.NEXT_PUBLIC_BUILDER_CODE = "0xdeadbeef";
    const payload = await buildPayload(DONOR_PK, 3n);
    mocks.readDepositNonce.mockResolvedValueOnce(3n);

    const res = await post(payload);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { txHash: string; donor: string; relayer: string };
    expect(body.txHash).toBe("0xfeedface");
    expect(body.donor.toLowerCase()).toBe(payload.donor.toLowerCase());
    expect(body.relayer.toLowerCase()).toBe(privateKeyToAccount(RELAYER_PK).address.toLowerCase());

    expect(mocks.sendTransaction).toHaveBeenCalledTimes(1);
    const tx = mocks.sendTransaction.mock.calls[0][0] as { to: string; data: `0x${string}` };
    expect(tx.to.toLowerCase()).toBe(ESCROW);
    expect(tx.data.endsWith("deadbeef")).toBe(true);
    expect(tx.data.slice(0, 10)).toBe(
      getFunctionSelector(
        "createGiftWithSwapPermit((address,uint256,string,string,string,string,uint64,uint64,uint8,bytes32,uint256),(address,uint256,uint256,uint24,uint256),address,uint256,uint256,bytes,bytes)",
      ),
    );
    const decoded = decodeFunctionData({ abi: createWithSwapPermitAbi, data: `0x${tx.data.slice(2, -8)}` });
    expect(decoded.functionName).toBe("createGiftWithSwapPermit");
    expect((decoded.args[2] as string).toLowerCase()).toBe(payload.donor.toLowerCase());
  });
});
