// Shared gift-building helpers for every gift surface (GiftForm on /gift/…, the
// GiftWidget on /[handle]): card themes, the claim window, byte caps, the deposit
// parameters the escrow takes, and the injected-wallet calls. Pure apart from
// `connectWallet` and `sendTransaction`, which talk to `window.ethereum`.
import { keccak256, parseUnits, stringToBytes } from "viem";

import { type Address, findEscrowAddress } from "./chain";
import { UnlockType, withBuilderCode, type DepositParams } from "./escrow";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

/** Preset card themes, as sent on chain. */
export const THEMES = ["stonks", "rocket", "midnight", "diamond hands", "paper hands", "to the moon"];
/** Select value meaning "type your own meme theme" (F6). */
export const CUSTOM_THEME = "__custom";
/** Fixed claim window, above the escrow's 24-hour minimum. */
export const CLAIM_WINDOW_SECONDS = 604800n;
/** Past this age a feed answer is labelled "last close", not live. */
export const STALE_AFTER_SECONDS = 3600;
/** The pay token is 6-dec USDC, so USD amounts parse at six places. */
export const PAY_TOKEN_DECIMALS = 6;
/** Escrow caps, in UTF-8 bytes. */
export const MAX_MESSAGE_BYTES = 280;
export const MAX_THEME_BYTES = 32;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** `datetime-local` value for `ms` in the browser's local timezone. */
export function localInputValue(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** UTF-8 byte length, matching the escrow's length checks. */
export function byteLength(s: string) {
  return new TextEncoder().encode(s).length;
}

/** Pay-token amount in raw 6-dec units; undefined when empty, unparsable or zero. */
export function parsePayAmount(v: string): bigint | undefined {
  const trimmed = v.trim();
  if (!trimmed) return undefined;
  let raw: bigint;
  try {
    raw = parseUnits(trimmed, PAY_TOKEN_DECIMALS);
  } catch {
    return undefined;
  }
  return raw > 0n ? raw : undefined;
}

/** Error text for a theme value, or undefined when it fits the escrow's 32-byte cap. */
export function themeError(value: string): string | undefined {
  if (!value) return "custom theme is required";
  if (byteLength(value) > MAX_THEME_BYTES) return "theme exceeds 32 bytes";
  return undefined;
}

export interface GiftFields {
  token: Address;
  amount: bigint;
  platform: string;
  handle: string;
  cardTheme: string;
  message: string;
  unlockType: UnlockType;
  /** Unlock time as a `datetime-local` string (time unlock only). */
  unlockAt: string;
  /** Free-text milestone, hashed on chain (milestone unlock only). */
  milestoneSpec: string;
}

/** Escrow deposit parameters for one gift, keyed to `nowSec`. */
export function buildDepositParams(f: GiftFields, nowSec: bigint): DepositParams {
  const unlock =
    f.unlockType === UnlockType.TIME ? BigInt(Math.floor(new Date(f.unlockAt).getTime() / 1000)) : nowSec;
  return {
    token: f.token,
    amount: f.amount,
    platform: f.platform,
    handle: f.handle,
    cardTheme: f.cardTheme,
    message: f.message,
    unlockTimestamp: unlock,
    expiryTimestamp: unlock + CLAIM_WINDOW_SECONDS,
    unlockType: f.unlockType,
    milestoneHash:
      f.unlockType === UnlockType.MILESTONE ? keccak256(stringToBytes(f.milestoneSpec)) : `0x${"0".repeat(64)}`,
    maxCostBasisUSD: 0n,
  };
}

/** Asks the injected wallet for its first account. */
export async function connectWallet(): Promise<Address> {
  const accounts = (await window.ethereum!.request({ method: "eth_requestAccounts" })) as string[];
  return accounts[0] as Address;
}

/**
 * Sends one transaction through the injected wallet. Escrow-bound calls carry the
 * Builder Code suffix; router and token calls stay strict ABI.
 */
export async function sendTransaction(from: Address, to: Address, data: `0x${string}`): Promise<`0x${string}`> {
  const escrow = findEscrowAddress();
  const tx = escrow && to.toLowerCase() === escrow.toLowerCase() ? withBuilderCode({ from, to, data }) : { from, to, data };
  return (await window.ethereum!.request({ method: "eth_sendTransaction", params: [tx] })) as `0x${string}`;
}
