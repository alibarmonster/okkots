// Claim voucher behaviour per Task 32: the typed-data digests must match
// the escrow's EIP-712 domain ("okkots StonkGift", "1") and the pinned
// ClaimAuth / MilestoneClaimAuth typehashes byte for byte, the API
// rejects an unknown gift id, and the claim page renders the
// "gas not sponsored" notice when no paymaster is configured.
// Hex fixtures carry explicit `0x${string}` types: a template built from
// `String.repeat` widens to plain `string`, which the typed viem params
// reject.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
// JSX stays out of this file (the plan names it .ts), so the page renders
// through createElement.
import { createElement } from "react";
import { concatHex, encodeAbiParameters, keccak256, stringToBytes, verifyTypedData } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { POST } from "../app/api/claim/route";
import ClaimPage from "../app/claim/[giftId]/page";
import { GiftStatus, UnlockType, type Gift } from "../lib/escrow";
import {
  CLAIM_TYPES,
  CLAIM_TYPEHASH,
  EIP712_NAME,
  EIP712_VERSION,
  MILESTONE_CLAIM_TYPEHASH,
  claimVoucherDigest,
  eip712Domain,
  handleHash,
  milestoneVoucherDigest,
  signVoucher,
  signWishlistVoucher,
  WISHLIST_TYPES,
} from "../lib/voucher";

const readGift = vi.hoisted(() => vi.fn());

vi.mock("../lib/escrow", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../lib/escrow")>()),
  readGift,
}));

vi.mock("next/navigation", () => ({
  useParams: () => ({ giftId: `0x${"ab".repeat(32)}` }),
}));

const PK = `0x${"01".repeat(32)}` as `0x${string}`;
const SIGNER = privateKeyToAccount(PK).address;
const ESCROW = `0x${"1".repeat(40)}` as `0x${string}`;
const GIFT_ID = `0x${"ab".repeat(32)}` as `0x${string}`;
const RECIPIENT = `0x${"b".repeat(40)}` as `0x${string}`;
const DEADLINE = 1700000000n;
const HANDLE_HASH = `0x${"cd".repeat(32)}` as `0x${string}`;
const MILESTONE_HASH = `0x${"ef".repeat(32)}` as `0x${string}`;
/** EIP712Domain(string name,string version,uint256 chainId,address verifyingContract). */
const DOMAIN_TYPEHASH = "0x8b73c3c69bb8fe3d512ecc4cf759cc79239f7b179b0ffacaa9a75d522b39400f";
const domain = eip712Domain(ESCROW, 8453);

function zeroGift(): Gift {
  return {
    sender: `0x${"0".repeat(40)}`,
    token: `0x${"0".repeat(40)}`,
    amount: 0n,
    costBasisUSD: 0n,
    priceUpdatedAt: 0n,
    unlockTimestamp: 0n,
    expiryTimestamp: 0n,
    unlockType: UnlockType.TIME,
    status: GiftStatus.PENDING,
    milestoneHash: `0x${"0".repeat(64)}`,
    handleHash: `0x${"0".repeat(64)}`,
    platform: "",
    handle: "",
    cardTheme: "",
    message: "",
  };
}

function pendingGift(): Gift {
  return {
    ...zeroGift(),
    sender: `0x${"c".repeat(40)}`,
    token: `0x${"a".repeat(40)}`,
    amount: 10n ** 18n,
    expiryTimestamp: 2000000000n,
    status: GiftStatus.PENDING,
    handleHash: HANDLE_HASH,
    platform: "x",
    handle: "streamer",
    message: "gm",
  };
}

describe("voucher", () => {
  it("hashes the time-claim digest against the escrow's domain and typehash fixture", () => {
    const auth = { giftId: GIFT_ID, handleHash: HANDLE_HASH, recipient: RECIPIENT, deadline: DEADLINE };
    expect(CLAIM_TYPEHASH).toBe("0x3e12274b677d07ce6b7804673f2eab7c25707f9a4b191693bdd6312a8d421c15");
    const domainSeparator = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [DOMAIN_TYPEHASH, keccak256(stringToBytes(EIP712_NAME)), keccak256(stringToBytes(EIP712_VERSION)), 8453n, ESCROW],
    ));
    const structHash = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "address" }, { type: "uint256" }],
      [CLAIM_TYPEHASH, GIFT_ID, HANDLE_HASH, RECIPIENT, DEADLINE],
    ));
    expect(claimVoucherDigest(auth, domain)).toBe(keccak256(concatHex(["0x1901", domainSeparator, structHash])));
  });

  it("hashes the milestone-claim digest against the escrow's typehash fixture", () => {
    const auth = {
      giftId: GIFT_ID,
      handleHash: HANDLE_HASH,
      recipient: RECIPIENT,
      milestoneHash: MILESTONE_HASH,
      deadline: DEADLINE,
    };
    expect(MILESTONE_CLAIM_TYPEHASH).toBe(
      "0xdc1b5bc61d96ce170cb19131dd66419162f66a8757ace8e7cfb6fe122b28924f",
    );
    const domainSeparator = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "address" }],
      [DOMAIN_TYPEHASH, keccak256(stringToBytes(EIP712_NAME)), keccak256(stringToBytes(EIP712_VERSION)), 8453n, ESCROW],
    ));
    const structHash = keccak256(encodeAbiParameters(
      [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "address" }, { type: "bytes32" }, { type: "uint256" }],
      [MILESTONE_CLAIM_TYPEHASH, GIFT_ID, HANDLE_HASH, RECIPIENT, MILESTONE_HASH, DEADLINE],
    ));
    expect(milestoneVoucherDigest(auth, domain)).toBe(keccak256(concatHex(["0x1901", domainSeparator, structHash])));
  });

  it("signs with the signer key so recovery returns the signer address", async () => {
    const auth = { giftId: GIFT_ID, handleHash: HANDLE_HASH, recipient: RECIPIENT, deadline: DEADLINE };
    const signature = await signVoucher(auth, domain, PK);
    expect(
      await verifyTypedData({ address: SIGNER, domain, types: CLAIM_TYPES, primaryType: "ClaimAuth", message: auth, signature }),
    ).toBe(true);
  });

  it("signWishlistVoucher recovers to the signer", async () => {
    const auth = { handleHash: HANDLE_HASH, token: RECIPIENT, deadline: DEADLINE };
    const signature = await signWishlistVoucher(auth, domain, PK);
    expect(
      await verifyTypedData({ address: SIGNER, domain, types: WISHLIST_TYPES, primaryType: "WishlistAuth", message: auth, signature }),
    ).toBe(true);
  });

  it("hashes handles the way HandleLib does: platform and lowered handle", () => {
    const expected = keccak256(encodeAbiParameters(
      [{ type: "string" }, { type: "string" }],
      ["x", "streamer"],
    ));
    expect(handleHash("x", "Streamer")).toBe(expected);
  });
});

describe("POST /api/claim", () => {
  // the unverified dev path is refused on Base mainnet (the default chain)
  beforeEach(() => {
    process.env.NEXT_PUBLIC_CHAIN_ID = "84532";
  });
  afterEach(() => {
    delete process.env.NEXT_PUBLIC_CHAIN_ID;
  });

  it("rejects an unknown gift id", async () => {
    readGift.mockResolvedValue(zeroGift());
    const res = await POST(new Request("http://localhost/api/claim", {
      method: "POST",
      body: JSON.stringify({ giftId: GIFT_ID, platform: "x", handle: "streamer", recipient: RECIPIENT }),
    }));
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toContain("unknown gift id");
  });
});

describe("claim page", () => {
  type RequestArgs = { method: string; params?: unknown[] };
  let request: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    process.env.NEXT_PUBLIC_ESCROW_ADDRESS = ESCROW;
    readGift.mockResolvedValue(pendingGift());
    request = vi.fn(async (args: RequestArgs): Promise<unknown> =>
      args.method === "eth_requestAccounts" ? [`0x${"d".repeat(40)}`] : `0x${"f".repeat(64)}`,
    );
    vi.stubGlobal("ethereum", { request });
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      auth: { giftId: GIFT_ID, handleHash: HANDLE_HASH, recipient: RECIPIENT, deadline: "1700000000" },
      signature: `0x${"5".repeat(130)}`,
      sponsored: false,
    }), { status: 200, headers: { "content-type": "application/json" } })));
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    delete process.env.NEXT_PUBLIC_ESCROW_ADDRESS;
  });

  it('renders the "gas not sponsored" notice and sends a plain transaction without a paymaster', async () => {
    render(createElement(ClaimPage));
    await screen.findByText("status: pending");
    fireEvent.click(screen.getByRole("button", { name: "Claim gift" }));
    expect(await screen.findByText("gas not sponsored — no paymaster configured")).toBeTruthy();
    const send = request.mock.calls.find(([args]) => args.method === "eth_sendTransaction");
    expect(send).toBeDefined();
    const tx = (send![0] as RequestArgs).params![0] as { data: string; to: string };
    expect(tx.to.toLowerCase()).toBe(ESCROW);
    expect(tx.data.length).toBeGreaterThan(2);
  });
});
