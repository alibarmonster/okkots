// Shared helpers for the relay routes (names and gifts): request-field parsing and
// translating a failed relay into a message that is safe to show. Raw
// error text from the send path is never returned, since it can touch
// the relayer key.
import { BaseError, decodeErrorResult, isHex, parseAbi, type Hex } from "viem";

const relayErrorsAbi = parseAbi([
  "error NameInvalid()",
  "error NameReserved()",
  "error NameTaken()",
  "error OwnerHasName()",
  "error NotNameOwner()",
  "error ProfileTooLong()",
  "error SignatureExpired()",
  "error InvalidSignature()",
  // escrow errors (InvalidSignature above shares the selector)
  "error GiftNotPending()",
  "error Expired()",
  "error RecipientNotAuthorized(address account)",
  "error TokenNotApproved()",
  "error PotNotPending()",
  // swap slippage: the escrow's own floor, and the priced mock router's
  "error SwapOutputTooLow(uint256 received, uint256 minStockOut)",
  "error TooLittleReceived(uint256 received, uint256 minimum)",
]);

const SLIPPAGE_MESSAGE = "the price moved — try again with a fresh quote";

const REVERT_MESSAGES: Record<string, string> = {
  NameInvalid: "invalid username",
  NameReserved: "that username is reserved",
  NameTaken: "that username is taken",
  OwnerHasName: "this account already has a username",
  NotNameOwner: "you do not own a username",
  ProfileTooLong: "profile text is too long",
  SignatureExpired: "the signature expired, try again",
  InvalidSignature: "invalid signature",
  GiftNotPending: "this gift was already claimed or refunded",
  Expired: "this gift or signature has expired",
  RecipientNotAuthorized: "that account is not authorized to receive this gift",
  TokenNotApproved: "that token is not approved for gifts",
  PotNotPending: "this pot is already settled",
  SwapOutputTooLow: SLIPPAGE_MESSAGE,
  TooLittleReceived: SLIPPAGE_MESSAGE,
};

export const SIGNATURE_EXPIRED_MESSAGE = REVERT_MESSAGES.SignatureExpired;

/** Decimal-string deadline as a bigint, or undefined when malformed. */
export function parseDeadline(raw: unknown): bigint | undefined {
  if (typeof raw !== "string" || !/^\d+$/.test(raw)) return undefined;
  return BigInt(raw);
}

/** True for a 0x-prefixed 65-byte hex signature. */
export function isSignature(raw: unknown): raw is Hex {
  return typeof raw === "string" && /^0x[0-9a-fA-F]{130}$/.test(raw);
}

/** True when the deadline (unix seconds) is not in the future. */
export function isExpired(deadline: bigint, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  return deadline <= BigInt(nowSeconds);
}

function revertData(e: unknown): Hex | undefined {
  if (!(e instanceof BaseError)) return undefined;
  let found: Hex | undefined;
  e.walk((err) => {
    const data = (err as { data?: unknown }).data;
    if (!found && typeof data === "string" && isHex(data) && data.length >= 10) found = data;
    return false;
  });
  return found;
}

/** Clear message for a failed relay: a decoded contract revert, "transaction reverted", else a generic one. */
export function relayFailureMessage(e: unknown): string {
  if (e instanceof Error && e.message === "transaction reverted") return "transaction reverted";
  const data = revertData(e);
  if (data) {
    try {
      const { errorName } = decodeErrorResult({ abi: relayErrorsAbi, data });
      if (REVERT_MESSAGES[errorName]) return REVERT_MESSAGES[errorName];
    } catch {
      // unknown selector: fall through to the generic message
    }
  }
  return "the transaction could not be sent";
}
