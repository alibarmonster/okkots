// EIP-712 claim vouchers per Task 32: mirrors the escrow's
// "okkots StonkGift" / "1" domain and ClaimAuth / MilestoneClaimAuth
// typehashes so the signer's signature is the exact bytes `claimGift` /
// `claimMilestoneGift` recover, plus the HandleLib-compatible identity
// hash the dev session verifies against the stored gift; plus the Privy
// identity extraction the claim paths verify against.
import { hashTypedData, keccak256, stringToBytes, encodeAbiParameters } from "viem";
import { signTypedData } from "viem/accounts";

import type { Address } from "./chain";

/** EIP-712 domain name, matching the escrow's `EIP712("okkots StonkGift", "1")`. */
export const EIP712_NAME = "okkots StonkGift";

/** EIP-712 domain version. */
export const EIP712_VERSION = "1";

/** `ClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,uint256 deadline)`. */
export const CLAIM_TYPEHASH = keccak256(
  stringToBytes("ClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,uint256 deadline)"),
);

/** `MilestoneClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,bytes32 milestoneHash,uint256 deadline)`. */
export const MILESTONE_CLAIM_TYPEHASH = keccak256(
  stringToBytes(
    "MilestoneClaimAuth(bytes32 giftId,bytes32 handleHash,address recipient,bytes32 milestoneHash,uint256 deadline)",
  ),
);

/** `WishlistAuth`... plus `SwapGiftAuth` for gasless USDC gifts (F10). */
export const SWAP_GIFT_TYPEHASH = keccak256(
  stringToBytes(
    "SwapGiftAuth(address donor,address stockToken,address payToken,uint256 payAmount,uint256 minStockOut,bytes32 handleHash,string platform,string handle,string cardTheme,string message,uint64 unlockTimestamp,uint64 expiryTimestamp,uint8 unlockType,bytes32 milestoneHash,uint256 nonce,uint256 deadline)",
  ),
);

/** Signed authorization for one TIME claim, mirroring the escrow's `ClaimAuth`. */
export interface ClaimAuth {
  giftId: `0x${string}`;
  handleHash: `0x${string}`;
  recipient: Address;
  deadline: bigint;
}

/** Signed authorization for one MILESTONE claim, mirroring the escrow's `MilestoneClaimAuth`. */
export interface MilestoneClaimAuth {
  giftId: `0x${string}`;
  handleHash: `0x${string}`;
  recipient: Address;
  milestoneHash: `0x${string}`;
  deadline: bigint;
}

/** Signed creator wishlist choice, mirroring the escrow's `WishlistAuth`. */
export interface WishlistAuth {
  handleHash: `0x${string}`;
  token: Address;
  deadline: bigint;
}

/** Signed donor intent for one gasless USDC swap gift, mirroring `StonkGiftEscrow.SwapGiftAuth`. */
export interface SwapGiftAuth {
  donor: Address;
  stockToken: Address;
  payToken: Address;
  payAmount: bigint;
  minStockOut: bigint;
  handleHash: `0x${string}`;
  platform: string;
  handle: string;
  cardTheme: string;
  message: string;
  unlockTimestamp: bigint;
  expiryTimestamp: bigint;
  unlockType: number;
  milestoneHash: `0x${string}`;
  nonce: bigint;
  deadline: bigint;
}

/** EIP-712 domain the escrow's `_domainSeparatorV4` produces on one chain. */
export interface VoucherDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: Address;
}

export const CLAIM_TYPES = {
  ClaimAuth: [
    { name: "giftId", type: "bytes32" },
    { name: "handleHash", type: "bytes32" },
    { name: "recipient", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const MILESTONE_TYPES = {
  MilestoneClaimAuth: [
    { name: "giftId", type: "bytes32" },
    { name: "handleHash", type: "bytes32" },
    { name: "recipient", type: "address" },
    { name: "milestoneHash", type: "bytes32" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const WISHLIST_TYPES = {
  WishlistAuth: [
    { name: "handleHash", type: "bytes32" },
    { name: "token", type: "address" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

export const SWAP_GIFT_TYPES = {
  SwapGiftAuth: [
    { name: "donor", type: "address" },
    { name: "stockToken", type: "address" },
    { name: "payToken", type: "address" },
    { name: "payAmount", type: "uint256" },
    { name: "minStockOut", type: "uint256" },
    { name: "handleHash", type: "bytes32" },
    { name: "platform", type: "string" },
    { name: "handle", type: "string" },
    { name: "cardTheme", type: "string" },
    { name: "message", type: "string" },
    { name: "unlockTimestamp", type: "uint64" },
    { name: "expiryTimestamp", type: "uint64" },
    { name: "unlockType", type: "uint8" },
    { name: "milestoneHash", type: "bytes32" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
} as const;

/**
 * EIP-712 domain for the escrow at `verifyingContract` on `chainId`.
 * @param verifyingContract Escrow address.
 * @param chainId Chain the escrow lives on.
 * @returns Domain matching the contract's `_domainSeparatorV4` inputs.
 */
export function eip712Domain(verifyingContract: Address, chainId: number): VoucherDomain {
  return { name: EIP712_NAME, version: EIP712_VERSION, chainId, verifyingContract };
}

/**
 * Normalized identity of (platform, handle), matching HandleLib.hash:
 * `keccak256(abi.encode(platform, loweredHandle))`.
 * @param platform Verbatim platform name.
 * @param handle Display handle; upper-case ASCII is lowered first.
 * @returns The handle hash the escrow binds gifts and claim auths to.
 */
export function handleHash(platform: string, handle: string): `0x${string}` {
  return keccak256(
    encodeAbiParameters(
      [{ name: "platform", type: "string" }, { name: "handle", type: "string" }],
      [platform, handle.toLowerCase()],
    ),
  );
}

/**
 * Privy-side identity the claim paths verify against: the linked
 * X/Twitch account plus the embedded wallet. Lives in this pure module
 * because both the client session (lib/session) and the server claim
 * route read it; type-only here is erased on both sides.
 */
export interface SessionUser {
  platform: string;
  handle: string;
  wallet?: Address;
}

/**
 * Extracts the first linked X/Twitch account and the embedded wallet from
 * a Privy linked-accounts list. Shared by the client session and the
 * claim route's server-side verification, so both read identity the
 * same way.
 * @param linkedAccounts The user's Privy `linkedAccounts` array.
 * @returns The `{platform, handle, wallet?}` identity, or null when no
 *          X/Twitch account (or one without a username) is linked.
 */
export function privyIdentity(linkedAccounts: unknown[]): SessionUser | null {
  const linked = linkedAccounts as Array<Record<string, unknown>>;
  const social = linked.find(
    (a) => a.type === "twitter_oauth" || a.type === "twitch_oauth",
  );
  if (!social || typeof social.username !== "string" || !social.username) return null;
  const wallet = linked.find(
    (a) =>
      a.type === "wallet" &&
      (a.walletClientType === "privy" || a.walletClientType === "privy-v2") &&
      typeof a.address === "string",
  );
  return {
    platform: social.type === "twitter_oauth" ? "x" : "twitch",
    handle: social.username,
    wallet: wallet?.address as Address | undefined,
  };
}

/**
 * Typed-data digest of `auth`, byte-identical to `hashClaimAuth(auth)`.
 * @param auth TIME claim authorization.
 * @param domain Escrow EIP-712 domain.
 * @returns The digest the trusted signer signs.
 */
export function claimVoucherDigest(auth: ClaimAuth, domain: VoucherDomain): `0x${string}` {
  return hashTypedData({ domain, types: CLAIM_TYPES, primaryType: "ClaimAuth", message: auth });
}

/**
 * Typed-data digest of `auth`, byte-identical to `hashMilestoneClaimAuth(auth)`.
 * @param auth MILESTONE claim authorization.
 * @param domain Escrow EIP-712 domain.
 * @returns The digest the trusted signer signs.
 */
export function milestoneVoucherDigest(auth: MilestoneClaimAuth, domain: VoucherDomain): `0x${string}` {
  return hashTypedData({ domain, types: MILESTONE_TYPES, primaryType: "MilestoneClaimAuth", message: auth });
}

/**
 * Typed-data digest of `auth`, byte-identical to `hashSwapGiftAuth(auth)`.
 * @param auth Donor gift intent for `createGiftWithSwapPermit`.
 * @param domain Escrow EIP-712 domain.
 * @returns The digest the donor signs.
 */
export function swapGiftVoucherDigest(auth: SwapGiftAuth, domain: VoucherDomain): `0x${string}` {
  return hashTypedData({ domain, types: SWAP_GIFT_TYPES, primaryType: "SwapGiftAuth", message: auth });
}

/**
 * Signs a TIME or MILESTONE claim authorization with the trusted signer key.
 * @param auth Authorization whose shape picks the typehash.
 * @param domain Escrow EIP-712 domain.
 * @param signerPk `SIGNER_PK` hex private key.
 * @returns The `r || s || v` signature `claimGift` recovers.
 * @throws Error when the key is invalid.
 */
export async function signVoucher(
  auth: ClaimAuth | MilestoneClaimAuth,
  domain: VoucherDomain,
  signerPk: `0x${string}`,
): Promise<`0x${string}`> {
  return "milestoneHash" in auth
    ? signTypedData({ privateKey: signerPk, domain, types: MILESTONE_TYPES, primaryType: "MilestoneClaimAuth", message: auth })
    : signTypedData({ privateKey: signerPk, domain, types: CLAIM_TYPES, primaryType: "ClaimAuth", message: auth });
}

/**
 * Signs a wishlist authorization with the trusted signer key.
 * @param auth Handle hash, chosen stock token (zero clears) and deadline.
 * @param domain Escrow EIP-712 domain.
 * @param signerPk `SIGNER_PK` hex private key.
 * @returns The signature `setStockWishlist` recovers.
 * @throws Error when the key is invalid.
 */
export async function signWishlistVoucher(
  auth: WishlistAuth,
  domain: VoucherDomain,
  signerPk: `0x${string}`,
): Promise<`0x${string}`> {
  return signTypedData({ privateKey: signerPk, domain, types: WISHLIST_TYPES, primaryType: "WishlistAuth", message: auth });
}
