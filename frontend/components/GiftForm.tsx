"use client";
// Gift form per Task 31: token, amount, message, theme and unlock spec;
// live feed price with a staleness badge, a cost-basis preview in display
// units, and the deposit submitted through the injected wallet with the
// Builder Code suffix on the call data. Task 38: the amount parses at
// the token's own decimals — read from the escrow registry with the feed
// price — never a fixed 18.
import { useState } from "react";
import { keccak256, parseUnits, stringToBytes } from "viem";

import { type Address, getEscrowAddress } from "../lib/chain";
import { UnlockType, encodeDepositGift, readFeedPrice, withBuilderCode, type FeedPrice } from "../lib/escrow";
import { formatUSD, valueUSD } from "../lib/format";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

const THEMES = ["stonks", "rocket", "midnight"];
/** Fixed claim window, above the escrow's 24-hour minimum. */
const CLAIM_WINDOW_SECONDS = 604800n;
/** Past this age a feed answer is labelled "last close", not live. */
const STALE_AFTER_SECONDS = 3600;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/** `datetime-local` value for `ms` in the browser's local timezone. */
function localInputValue(ms: number) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** UTF-8 byte length, matching the escrow's MAX_MESSAGE_LENGTH check. */
function byteLength(s: string) {
  return new TextEncoder().encode(s).length;
}

/** Props: routed platform and handle the gift is addressed to. */
export interface GiftFormProps {
  platform: string;
  handle: string;
}

/**
 * Viewer-side deposit form for one (platform, handle).
 * Submits `depositGift` via `eth_sendTransaction` from the injected wallet;
 * validates amount and the 280-byte message cap before any wallet call.
 */
export default function GiftForm({ platform, handle }: GiftFormProps) {
  const [token, setToken] = useState("");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [theme, setTheme] = useState(THEMES[0]);
  const [unlockType, setUnlockType] = useState<UnlockType>(UnlockType.TIME);
  const [unlockAt, setUnlockAt] = useState(() => localInputValue(Date.now()));
  const [milestoneSpec, setMilestoneSpec] = useState("");
  const [feed, setFeed] = useState<FeedPrice | null>(null);
  const [feedToken, setFeedToken] = useState<Address | "">("");
  const [error, setError] = useState<string>();
  const [txHash, setTxHash] = useState<`0x${string}`>();

  const escrowConfigured = Boolean(process.env.NEXT_PUBLIC_ESCROW_ADDRESS);
  const stale = feed !== null && Math.floor(Date.now() / 1000) - feed.updatedAt > STALE_AFTER_SECONDS;
  const preview = feed && Number(amount) > 0 ? formatUSD(valueUSD(Number(amount), feed.price)) : undefined;

  async function loadPrice() {
    setError(undefined);
    const trimmed = token.trim() as Address;
    try {
      setFeed(await readFeedPrice(trimmed));
      setFeedToken(trimmed);
    } catch (e) {
      setFeed(null);
      setFeedToken("");
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submit() {
    setTxHash(undefined);
    setError(undefined);
    const trimmed = token.trim() as Address;
    if (!trimmed) return setError("token address is required");
    if (!amount.trim()) return setError("amount is required");
    if (byteLength(message) > 280) return setError("message exceeds 280 bytes");
    if (!window.ethereum) return setError("no injected wallet found");
    try {
      // the loaded feed answers for the typed token; anything else is
      // read fresh so the amount parses at the token's own decimals
      const info = feed && feedToken === trimmed ? feed : await readFeedPrice(trimmed);
      let raw: bigint;
      try {
        raw = parseUnits(amount.trim(), info.decimals);
      } catch {
        return setError("amount is required");
      }
      if (raw <= 0n) return setError("amount is required");
      const accounts = (await window.ethereum.request({ method: "eth_requestAccounts" })) as string[];
      const from = accounts[0] as Address;
      const unlock = unlockType === UnlockType.TIME
        ? BigInt(Math.floor(new Date(unlockAt).getTime() / 1000))
        : BigInt(Math.floor(Date.now() / 1000));
      const data = encodeDepositGift({
        token: trimmed,
        amount: raw,
        platform,
        handle,
        cardTheme: theme,
        message,
        unlockTimestamp: unlock,
        expiryTimestamp: unlock + CLAIM_WINDOW_SECONDS,
        unlockType,
        milestoneHash: unlockType === UnlockType.MILESTONE
          ? keccak256(stringToBytes(milestoneSpec))
          : `0x${"0".repeat(64)}`,
        maxCostBasisUSD: 0n,
      });
      const hash = (await window.ethereum.request({
        method: "eth_sendTransaction",
        params: [withBuilderCode({ from, to: getEscrowAddress(), data })],
      })) as `0x${string}`;
      setTxHash(hash);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {!escrowConfigured && (
        <p className="text-amber-400">
          chain not wired: set NEXT_PUBLIC_ESCROW_ADDRESS — deposits will fail
        </p>
      )}
      <div className="flex gap-2">
        <div className="flex flex-1 flex-col gap-1">
          <label htmlFor="token">Token</label>
          <input
            id="token"
            className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
        <button
          type="button"
          className="mt-6 rounded border border-neutral-700 px-3 py-1"
          onClick={loadPrice}
        >
          Load price
        </button>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="amount">Amount</label>
        <input
          id="amount"
          inputMode="decimal"
          className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </div>
      {feed && (
        <p>
          Feed price {formatUSD(feed.price)}{" "}
          <span className={stale ? "text-amber-400" : "text-emerald-400"}>
            {stale ? "last close" : "live"}
          </span>
        </p>
      )}
      {preview && <p>Cost basis preview: ≈ {preview}</p>}
      <div className="flex flex-col gap-1">
        <label htmlFor="message">Message</label>
        <textarea
          id="message"
          className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="theme">Theme</label>
        <select
          id="theme"
          className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
        >
          {THEMES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor="unlock-type">Unlock type</label>
        <select
          id="unlock-type"
          className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
          value={unlockType}
          onChange={(e) => setUnlockType(Number(e.target.value) as UnlockType)}
        >
          <option value={UnlockType.TIME}>time</option>
          <option value={UnlockType.MILESTONE}>milestone</option>
        </select>
      </div>
      {unlockType === UnlockType.TIME ? (
        <div className="flex flex-col gap-1">
          <label htmlFor="unlock-at">Unlock at</label>
          <input
            id="unlock-at"
            type="datetime-local"
            className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
            value={unlockAt}
            onChange={(e) => setUnlockAt(e.target.value)}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1">
          <label htmlFor="milestone-spec">Milestone spec</label>
          <input
            id="milestone-spec"
            className="rounded border border-neutral-700 bg-neutral-900 px-2 py-1"
            value={milestoneSpec}
            onChange={(e) => setMilestoneSpec(e.target.value)}
          />
        </div>
      )}
      {error && <p role="alert" className="break-words text-red-400">{error}</p>}
      {txHash && <p className="break-all text-emerald-400">Sent: {txHash}</p>}
      <button
        type="button"
        className="rounded bg-emerald-600 px-4 py-2 font-semibold"
        onClick={submit}
      >
        Send gift
      </button>
    </div>
  );
}
