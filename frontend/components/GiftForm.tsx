"use client";
// Gift form per Task 31: token, amount, message, theme and unlock spec;
// live feed price with a staleness badge, a cost-basis preview in display
// units, and the deposit submitted through the injected wallet with the
// Builder Code suffix on the call data. Task 38: the amount parses at
// the token's own decimals — read from the escrow registry with the feed
// price — never a fixed 18. USDC task (2026-11-23): the pay switch —
// stock as before, or USDC through either a wallet-side swap
// (approve → exactInputSingle → depositGift, three named steps) or the
// escrow's atomic createGiftWithSwap — both quoted up front with a
// slippage floor and a 30-second staleness gate, and every pay failure
// named and retryable with a fresh quote, never a generic "failed".
import { useEffect, useState } from "react";
import { formatUnits, keccak256, parseUnits, stringToBytes } from "viem";

import {
  type Address,
  findEscrowAddress,
  getChainId,
  getEscrowAddress,
  getPayTokenAddress,
  getSwapRouterAddress,
} from "../lib/chain";
import {
  UnlockType,
  encodeCreateGiftWithSwap,
  encodeDepositGift,
  readDepositNonce,
  readFeedPrice,
  withBuilderCode,
  type DepositParams,
  type FeedPrice,
} from "../lib/escrow";
import {
  DEFAULT_POOL_FEE,
  PERMIT_TYPES,
  QUOTE_STALE_AFTER_SECONDS,
  SWAP_DEADLINE_SECONDS,
  SWAP_FAILURE_MESSAGES,
  classifySwapFailure,
  encodeApprove,
  encodeExactInputSingle,
  minOutFor,
  quoteUsdcToStock,
  readPermitMeta,
  readStockBalance,
  waitForTx,
  type SwapFailureKind,
  type SwapQuote,
} from "../lib/swap";
import { SWAP_GIFT_TYPES, eip712Domain, handleHash } from "../lib/voucher";
import { formatUSD, valueUSD } from "../lib/format";

declare global {
  interface Window {
    ethereum?: { request(args: { method: string; params?: unknown[] }): Promise<unknown> };
  }
}

const THEMES = ["stonks", "rocket", "midnight", "diamond hands", "paper hands", "to the moon"];
/** Select value meaning "type your own meme theme" (F6). */
const CUSTOM_THEME = "__custom";
/** Fixed claim window, above the escrow's 24-hour minimum. */
const CLAIM_WINDOW_SECONDS = 604800n;
/** Past this age a feed answer is labelled "last close", not live. */
const STALE_AFTER_SECONDS = 3600;
/** Slippage choices in basis points, per the task's 0.5 / 1 / 2 % ladder. */
const SLIPPAGE_CHOICES = [50, 100, 200];
/** The pay token is 6-dec USDC, so USD amounts parse at six places.
 *  ponytail: a second pay token with other decimals would need the
 *  escrow's payTokens registry read; add that when one ships. */
const PAY_TOKEN_DECIMALS = 6;
/** Wallet-route steps, each shown with its own state. */
const WALLET_ROUTE_STEPS = ["Approve USDC", "Swap to stock", "Deposit gift"] as const;
type StepState = "pending" | "active" | "done";

type PayCurrency = "stock" | "usdc";
type UsdcRoute = "wallet" | "atomic" | "gasless";
/** Quote plus the input key it answers for, so edited inputs never submit stale numbers. */
type KeyedQuote = SwapQuote & { key: string };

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

/** Pay-token amount in raw 6-dec units; undefined when empty, unparsable or zero. */
function parsePayAmount(v: string): bigint | undefined {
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

/** Props: routed platform and handle the gift is addressed to. */
export interface GiftFormProps {
  platform: string;
  handle: string;
  presets?: { symbol: string; name: string; address: Address }[];
  quickAmounts?: number[];
  /** Stock the streamer asked for (F9): preselected, never enforced. */
  wishlist?: Address | null;
}

/**
 * Viewer-side deposit form for one (platform, handle).
 * Pays in stock (`depositGift`) or USDC — either swapped in the user's
 * wallet then deposited, or atomically through the escrow's
 * `createGiftWithSwap`. Validates amount and the 280-byte message cap
 * before any wallet call. The streamer's wishlist token (F9) is
 * preselected but advisory: the viewer may still send any approved token.
 */
export default function GiftForm({ platform, handle, presets, quickAmounts, wishlist }: GiftFormProps) {
  const [token, setToken] = useState(wishlist ?? "");
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [theme, setTheme] = useState(THEMES[0]);
  const [customTheme, setCustomTheme] = useState("");
  const [unlockType, setUnlockType] = useState<UnlockType>(UnlockType.TIME);
  const [unlockAt, setUnlockAt] = useState(() => localInputValue(Date.now()));
  const [milestoneSpec, setMilestoneSpec] = useState("");
  const [feed, setFeed] = useState<FeedPrice | null>(null);
  const [feedToken, setFeedToken] = useState<Address | "">("");
  const [error, setError] = useState<string>();
  const [txHash, setTxHash] = useState<`0x${string}`>();

  // USDC pay state: currency, route, slippage, quote and its failure surface
  const [payCurrency, setPayCurrency] = useState<PayCurrency>("stock");
  const [usdcRoute, setUsdcRoute] = useState<UsdcRoute>("atomic");
  const [slippageBps, setSlippageBps] = useState(100);
  const [quote, setQuote] = useState<KeyedQuote | null>(null);
  const [steps, setSteps] = useState<StepState[]>(["pending", "pending", "pending"]);
  const [swapFailure, setSwapFailure] = useState<{ kind: SwapFailureKind; message: string } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const escrowConfigured = Boolean(findEscrowAddress());
  const payToken = getPayTokenAddress();
  const swapRouter = getSwapRouterAddress();
  const usdcAvailable = escrowConfigured && Boolean(payToken);
  const usdcMissing = [
    !escrowConfigured && "NEXT_PUBLIC_ESCROW_ADDRESS",
    !payToken && "NEXT_PUBLIC_PAY_TOKEN_ADDRESS",
  ].filter(Boolean) as string[];

  // one tick per second while USDC pay is on, so quote age stays honest
  useEffect(() => {
    if (payCurrency !== "usdc") return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [payCurrency]);

  const stale = feed !== null && Math.floor(Date.now() / 1000) - feed.updatedAt > STALE_AFTER_SECONDS;
  const preview = feed && Number(amount) > 0 ? formatUSD(valueUSD(Number(amount), feed.price)) : undefined;
  const quoteAge = quote ? Math.max(0, Math.floor((now - quote.fetchedAt) / 1000)) : 0;
  const quoteStale = quote !== null && quoteAge > QUOTE_STALE_AFTER_SECONDS;
  const currentQuoteKey = quote ? `${token.trim()}|${parsePayAmount(amount) ?? 0n}` : "";
  const sendDisabled =
    payCurrency === "usdc" &&
    (!quote || quoteStale || quote.key !== currentQuoteKey || !parsePayAmount(amount));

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

  /** Theme string sent on chain: preset name or the custom text (F6).
   *  Throws for an empty custom theme or one over the escrow's 32-byte
   *  cap — defense in depth, since both submit routes check first. */
  function cardTheme(): string {
    const value = theme === CUSTOM_THEME ? customTheme.trim() : theme;
    if (!value) throw new Error("custom theme is required");
    if (byteLength(value) > 32) throw new Error("theme exceeds 32 bytes");
    return value;
  }

  /** Error text for the current theme selection, or null when it fits the
   *  escrow's 32-byte cap. Both submit routes run this before any feed
   *  read or wallet call, so the failure never depends on chain state. */
  function themeError(): string | undefined {
    const value = theme === CUSTOM_THEME ? customTheme.trim() : theme;
    if (!value) return "custom theme is required";
    if (byteLength(value) > 32) return "theme exceeds 32 bytes";
    return undefined;
  }

  /** Shared gift fields for every pay route, keyed to `nowSec`. */
  function giftParams(amountRaw: bigint, nowSec: bigint): DepositParams {
    const unlock = unlockType === UnlockType.TIME
      ? BigInt(Math.floor(new Date(unlockAt).getTime() / 1000))
      : nowSec;
    return {
      token: token.trim() as Address,
      amount: amountRaw,
      platform,
      handle,
      cardTheme: cardTheme(),
      message,
      unlockTimestamp: unlock,
      expiryTimestamp: unlock + CLAIM_WINDOW_SECONDS,
      unlockType,
      milestoneHash: unlockType === UnlockType.MILESTONE
        ? keccak256(stringToBytes(milestoneSpec))
        : `0x${"0".repeat(64)}`,
      maxCostBasisUSD: 0n,
    };
  }

  async function connectWallet(): Promise<Address> {
    const accounts = (await window.ethereum!.request({ method: "eth_requestAccounts" })) as string[];
    return accounts[0] as Address;
  }

  /**
   * Sends one transaction through the injected wallet. Escrow-bound
   * calls carry the Builder Code suffix; router and token calls stay
   * strict ABI, which the router requires to decode.
   */
  async function send(from: Address, to: Address, data: `0x${string}`): Promise<`0x${string}`> {
    const escrow = findEscrowAddress();
    const tx = escrow && to.toLowerCase() === escrow.toLowerCase()
      ? withBuilderCode({ from, to, data })
      : { from, to, data };
    return (await window.ethereum!.request({ method: "eth_sendTransaction", params: [tx] })) as `0x${string}`;
  }

  async function submitStock() {
    setTxHash(undefined);
    setError(undefined);
    const trimmed = token.trim() as Address;
    if (!trimmed) return setError("token address is required");
    if (!amount.trim()) return setError("amount is required");
    if (byteLength(message) > 280) return setError("message exceeds 280 bytes");
    const invalidTheme = themeError();
    if (invalidTheme) return setError(invalidTheme);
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
      const from = await connectWallet();
      const data = encodeDepositGift(giftParams(raw, BigInt(Math.floor(Date.now() / 1000))));
      setTxHash(await send(from, getEscrowAddress(), data));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  /** Quotes the typed USDC amount into the typed stock, or names why it cannot. */
  async function loadQuote(): Promise<KeyedQuote | null> {
    setError(undefined);
    const stockToken = token.trim() as Address;
    if (!stockToken) {
      setError("token address is required");
      return null;
    }
    const amountIn = parsePayAmount(amount);
    if (!amountIn) {
      setError("amount is required");
      return null;
    }
    if (!payToken) {
      setError("usdc pay not wired: set NEXT_PUBLIC_PAY_TOKEN_ADDRESS");
      return null;
    }
    try {
      const q = await quoteUsdcToStock({ tokenIn: payToken, tokenOut: stockToken, amountIn, fee: DEFAULT_POOL_FEE });
      const keyed = { ...q, key: `${stockToken}|${amountIn}` };
      setQuote(keyed);
      return keyed;
    } catch (e) {
      setQuote(null);
      setError(e instanceof Error ? e.message : String(e));
      return null;
    }
  }

  async function submitUsdc(q: KeyedQuote | null) {
    setTxHash(undefined);
    setSwapFailure(null);
    const stockToken = token.trim() as Address;
    const amountIn = parsePayAmount(amount);
    if (!stockToken) return setError("token address is required");
    if (!amountIn) return setError("amount is required");
    if (byteLength(message) > 280) return setError("message exceeds 280 bytes");
    const invalidTheme = themeError();
    if (invalidTheme) return setError(invalidTheme);
    if (!window.ethereum) return setError("no injected wallet found");
    if (!q || q.key !== `${stockToken}|${amountIn}`) return setError("quote the swap first");
    if (Math.floor((Date.now() - q.fetchedAt) / 1000) > QUOTE_STALE_AFTER_SECONDS) {
      return setError("quote is stale — press Get quote");
    }
    // a dust quote can floor to zero; one unit keeps MinStockOutZero away
    const minStockOut = minOutFor(q.amountOut, slippageBps) || 1n;
    const nowSec = BigInt(Math.floor(Date.now() / 1000));
    const deadline = nowSec + BigInt(SWAP_DEADLINE_SECONDS);
    try {
      const from = await connectWallet();
      if (usdcRoute === "atomic") {
        const data = encodeCreateGiftWithSwap(
          giftParams(0n, nowSec),
          { tokenIn: payToken!, amountIn, minStockOut, fee: DEFAULT_POOL_FEE, deadline },
        );
        setTxHash(await send(from, getEscrowAddress(), data));
        return;
      }
      if (usdcRoute === "gasless") {
        const escrow = getEscrowAddress();
        const chainId = getChainId();
        const [permitMeta, nonce] = await Promise.all([
          readPermitMeta(payToken!, from),
          readDepositNonce(from),
        ]);
        const params = giftParams(0n, nowSec);
        const swapLeg = { tokenIn: payToken!, amountIn, minStockOut, fee: DEFAULT_POOL_FEE, deadline };
        const giftDeadline = deadline;
        const permitDeadline = deadline;
        const eip712DomainTypes = [
          { name: "name", type: "string" },
          { name: "version", type: "string" },
          { name: "chainId", type: "uint256" },
          { name: "verifyingContract", type: "address" },
        ];
        const permitPayload = {
          types: { EIP712Domain: eip712DomainTypes, ...PERMIT_TYPES },
          primaryType: "Permit",
          domain: { name: permitMeta.name, version: permitMeta.version, chainId, verifyingContract: payToken! },
          message: {
            owner: from,
            spender: escrow,
            value: amountIn.toString(),
            nonce: permitMeta.nonce.toString(),
            deadline: permitDeadline.toString(),
          },
        };
        const permitSig = (await window.ethereum!.request({
          method: "eth_signTypedData_v4",
          params: [from, JSON.stringify(permitPayload)],
        })) as `0x${string}`;
        const computedHandleHash = handleHash(params.platform, params.handle);
        const giftPayload = {
          types: { EIP712Domain: eip712DomainTypes, ...SWAP_GIFT_TYPES },
          primaryType: "SwapGiftAuth",
          domain: eip712Domain(escrow, chainId),
          message: {
            donor: from,
            stockToken: params.token,
            payToken: swapLeg.tokenIn,
            payAmount: swapLeg.amountIn.toString(),
            minStockOut: swapLeg.minStockOut.toString(),
            handleHash: computedHandleHash,
            platform: params.platform,
            handle: params.handle,
            cardTheme: params.cardTheme,
            message: params.message,
            unlockTimestamp: params.unlockTimestamp.toString(),
            expiryTimestamp: params.expiryTimestamp.toString(),
            unlockType: params.unlockType,
            milestoneHash: params.milestoneHash,
            nonce: nonce.toString(),
            deadline: giftDeadline.toString(),
          },
        };
        const giftSig = (await window.ethereum!.request({
          method: "eth_signTypedData_v4",
          params: [from, JSON.stringify(giftPayload)],
        })) as `0x${string}`;
        const res = await fetch("/api/gift", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            deposit: {
              ...params,
              amount: params.amount.toString(),
              unlockTimestamp: params.unlockTimestamp.toString(),
              expiryTimestamp: params.expiryTimestamp.toString(),
              maxCostBasisUSD: params.maxCostBasisUSD.toString(),
            },
            swap: {
              ...swapLeg,
              amountIn: swapLeg.amountIn.toString(),
              minStockOut: swapLeg.minStockOut.toString(),
              deadline: swapLeg.deadline.toString(),
            },
            donor: from,
            giftDeadline: giftDeadline.toString(),
            permitDeadline: permitDeadline.toString(),
            permitSig,
            giftSig,
          }),
        });
        const body = (await res.json()) as { txHash?: `0x${string}`; error?: string };
        if (!res.ok || !body.txHash) {
          setError(body.error ?? `gasless gift relay failed: HTTP ${res.status}`);
          return;
        }
        setTxHash(body.txHash);
        return;
      }
      // wallet route: approve → swap → deposit, three prompts, each named
      if (!swapRouter) throw new Error("swap router not configured: set NEXT_PUBLIC_SWAP_ROUTER_ADDRESS");
      setSteps(["active", "pending", "pending"]);
      await send(from, payToken!, encodeApprove(swapRouter, amountIn));
      setSteps(["done", "active", "pending"]);
      const balanceBefore = await readStockBalance(stockToken, from);
      const swapHash = await send(from, swapRouter, encodeExactInputSingle({
        tokenIn: payToken!,
        tokenOut: stockToken,
        fee: DEFAULT_POOL_FEE,
        recipient: from,
        deadline,
        amountIn,
        amountOutMinimum: minStockOut,
      }));
      await waitForTx(swapHash);
      const received = (await readStockBalance(stockToken, from)) - balanceBefore;
      if (received < minStockOut) {
        setSteps(["done", "done", "pending"]);
        setSwapFailure({ kind: "slippage", message: SWAP_FAILURE_MESSAGES.slippage });
        return;
      }
      setSteps(["done", "done", "active"]);
      setTxHash(await send(from, getEscrowAddress(), encodeDepositGift(giftParams(received, nowSec))));
      setSteps(["done", "done", "done"]);
    } catch (e) {
      const kind = classifySwapFailure(e);
      if (kind) setSwapFailure({ kind, message: SWAP_FAILURE_MESSAGES[kind] });
      else setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function submit() {
    if (payCurrency === "usdc") return void (await submitUsdc(quote));
    return void (await submitStock());
  }

  /** Every pay failure retries the same way: a fresh quote, then the route again. */
  async function retryWithFreshQuote() {
    if (!swapFailure) return;
    setSwapFailure(null);
    const fresh = await loadQuote();
    if (fresh) await submitUsdc(fresh);
  }

  return (
    <div className="flex flex-col gap-5">
      {!escrowConfigured && (
        <p className="w-fit max-w-full rounded-2xl bg-yellow-200 px-3 py-2 text-[13px] font-semibold break-words text-ink">
          chain not wired: set NEXT_PUBLIC_ESCROW_ADDRESS — deposits will fail
        </p>
      )}
      <fieldset className="flex flex-wrap gap-2">
        <legend className="mb-2 text-[13px] font-bold text-ink">Pay with</legend>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-4 py-2 text-[14px] font-bold text-ink accent-pink has-[:checked]:bg-ink has-[:checked]:text-paper has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
          <input
            type="radio"
            name="pay-currency"
            checked={payCurrency === "stock"}
            onChange={() => setPayCurrency("stock")}
          />{" "}
          Stock
        </label>
        <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-4 py-2 text-[14px] font-bold text-ink accent-pink has-[:checked]:bg-ink has-[:checked]:text-paper has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
          <input
            type="radio"
            name="pay-currency"
            disabled={!usdcAvailable}
            checked={payCurrency === "usdc"}
            onChange={() => setPayCurrency("usdc")}
          />{" "}
          USDC
        </label>
      </fieldset>
      {usdcMissing.length > 0 && (
        <p className="w-fit max-w-full rounded-2xl bg-yellow-200 px-3 py-2 text-[13px] font-semibold break-words text-ink">usdc pay not wired: set {usdcMissing.join(" and ")}</p>
      )}
      {wishlist && (
        <p className="w-fit rounded-2xl bg-lilac px-3 py-2 text-[13px] font-semibold text-ink">
          this streamer asked for{" "}
          {presets?.find((preset) => preset.address.toLowerCase() === wishlist.toLowerCase())?.symbol
            ?? `${wishlist.slice(0, 6)}…${wishlist.slice(-4)}`}{" "}
          — any approved token still works
        </p>
      )}
      {presets && presets.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <span className="text-[13px] font-bold text-ink">Tokenized stock</span>
          <div className="flex flex-wrap gap-2">
            {presets.map((preset) => {
              const selected = token.toLowerCase() === preset.address.toLowerCase();
              return (
                <button
                  key={preset.symbol}
                  type="button"
                  onClick={() => setToken(preset.address)}
                  className={
                    selected
                      ? "display -rotate-2 rounded-full bg-pink px-4 py-2 text-[16px] text-white transition-transform"
                      : "display rounded-full bg-paper-2 px-4 py-2 text-[16px] text-ink transition-colors hover:bg-yellow"
                  }
                >
                  {preset.symbol}
                </button>
              );
            })}
          </div>
        </div>
      )}
      <div className="flex flex-wrap items-end gap-2">
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <label htmlFor="token" className="text-[13px] font-bold text-ink">Token</label>
          <input
            id="token"
            className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
            value={token}
            onChange={(e) => setToken(e.target.value)}
          />
        </div>
        {payCurrency === "stock" && (
          <button
            type="button"
            className="rounded-full bg-ink px-5 py-3 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
            onClick={loadPrice}
          >
            Load price
          </button>
        )}
        {payCurrency === "usdc" && (
          <button
            type="button"
            className="rounded-full bg-ink px-5 py-3 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
            onClick={() => void loadQuote()}
          >
            Get quote
          </button>
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="amount" className="text-[13px] font-bold text-ink">{payCurrency === "usdc" ? "Amount (USDC)" : "Amount"}</label>
        <input
          id="amount"
          inputMode="decimal"
          className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
        {quickAmounts && quickAmounts.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-2">
            {quickAmounts.map((amt) => (
              <button
                key={amt}
                type="button"
                onClick={() => setAmount(String(amt))}
                className="rounded-full bg-paper-2 px-4 py-2 font-mono text-[13px] font-medium text-ink transition-colors hover:bg-yellow"
              >
                ${amt}
              </button>
            ))}
          </div>
        )}
      </div>
      {payCurrency === "stock" && feed && (
        <p className="text-[14px] font-semibold text-text-secondary">
          Feed price {formatUSD(feed.price)}{" "}
          <span className={stale ? "rounded-full bg-yellow-200 px-2 py-0.5 text-ink" : "rounded-full bg-gain-50 px-2 py-0.5 text-gain"}>
            {stale ? "last close" : "live"}
          </span>
        </p>
      )}
      {payCurrency === "stock" && preview && <p className="display text-[20px] text-ink">Cost basis preview: ≈ {preview}</p>}
      {payCurrency === "usdc" && (
        <fieldset className="flex flex-wrap gap-2">
          <legend className="mb-2 text-[13px] font-bold text-ink">Route</legend>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-4 py-2 text-[14px] font-bold text-ink accent-pink has-[:checked]:bg-ink has-[:checked]:text-paper has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
            <input
              type="radio"
              name="usdc-route"
              disabled={!swapRouter}
              checked={usdcRoute === "wallet"}
              onChange={() => setUsdcRoute("wallet")}
            />{" "}
            Swap, then gift
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-4 py-2 text-[14px] font-bold text-ink accent-pink has-[:checked]:bg-ink has-[:checked]:text-paper has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
            <input
              type="radio"
              name="usdc-route"
              checked={usdcRoute === "atomic"}
              onChange={() => setUsdcRoute("atomic")}
            />{" "}
            One transaction
          </label>
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-4 py-2 text-[14px] font-bold text-ink accent-pink has-[:checked]:bg-ink has-[:checked]:text-paper has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50">
            <input
              type="radio"
              name="usdc-route"
              checked={usdcRoute === "gasless"}
              onChange={() => setUsdcRoute("gasless")}
            />{" "}
            Gasless (permit)
          </label>
        </fieldset>
      )}
      {payCurrency === "usdc" && !swapRouter && (
        <p className="w-fit max-w-full rounded-2xl bg-yellow-200 px-3 py-2 text-[13px] font-semibold break-words text-ink">
          swap router not wired: set NEXT_PUBLIC_SWAP_ROUTER_ADDRESS — the one-transaction route still works
        </p>
      )}
      {payCurrency === "usdc" && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="slippage" className="text-[13px] font-bold text-ink">Slippage</label>
          <select
            id="slippage"
            className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
            value={slippageBps}
            onChange={(e) => setSlippageBps(Number(e.target.value))}
          >
            {SLIPPAGE_CHOICES.map((bps) => (
              <option key={bps} value={bps}>{bps / 100}%</option>
            ))}
          </select>
        </div>
      )}
      {payCurrency === "usdc" && quote && (
        <div className="flex flex-col gap-1 rounded-2xl bg-sky px-4 py-3 text-[14px] font-semibold text-ink">
          <p className="break-words">
            Quoted {formatUnits(quote.amountOut, quote.stockDecimals)} stock
            {quote.mock && (
              <span className="text-pink-700"> (mock rate — set NEXT_PUBLIC_QUOTER_ADDRESS for live quotes)</span>
            )}{" "}
            · quote age {quoteAge}s
            {quoteStale && <span className="text-pink-700"> — stale, press Get quote</span>}
          </p>
          <p>You pay {formatUSD(Number(amount) || 0)} USDC</p>
          <p className="break-words">
            Worst case {formatUnits(minOutFor(quote.amountOut, slippageBps) || 1n, quote.stockDecimals)} stock at{" "}
            {slippageBps / 100}% slippage
          </p>
        </div>
      )}
      {payCurrency === "usdc" && usdcRoute === "wallet" && (
        <ol aria-label="swap steps" className="flex flex-col gap-1 rounded-2xl bg-paper-2 px-4 py-3 font-mono text-[13px] text-ink">
          {WALLET_ROUTE_STEPS.map((label, i) => (
            <li key={label}>{label} — {steps[i]}</li>
          ))}
        </ol>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="message" className="text-[13px] font-bold text-ink">Message</label>
        <textarea
          id="message"
          className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          rows={3}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="theme" className="text-[13px] font-bold text-ink">Theme</label>
        <select
          id="theme"
          className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          value={theme}
          onChange={(e) => setTheme(e.target.value)}
        >
          {THEMES.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
          <option value={CUSTOM_THEME}>custom…</option>
        </select>
        {theme === CUSTOM_THEME && (
          <input
            id="custom-theme"
            aria-label="Custom theme"
            placeholder="your meme theme (32 bytes max)"
            className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
            value={customTheme}
            onChange={(e) => setCustomTheme(e.target.value)}
          />
        )}
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor="unlock-type" className="text-[13px] font-bold text-ink">Unlock type</label>
        <select
          id="unlock-type"
          className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          value={unlockType}
          onChange={(e) => setUnlockType(Number(e.target.value) as UnlockType)}
        >
          <option value={UnlockType.TIME}>time</option>
          <option value={UnlockType.MILESTONE}>milestone</option>
        </select>
      </div>
      {unlockType === UnlockType.TIME ? (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="unlock-at" className="text-[13px] font-bold text-ink">Unlock at</label>
          <input
            id="unlock-at"
            type="datetime-local"
            className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
            value={unlockAt}
            onChange={(e) => setUnlockAt(e.target.value)}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label htmlFor="milestone-spec" className="text-[13px] font-bold text-ink">Milestone spec</label>
          <input
            id="milestone-spec"
            className="rounded-2xl border-2 border-ink bg-card px-4 py-3 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
            value={milestoneSpec}
            onChange={(e) => setMilestoneSpec(e.target.value)}
          />
        </div>
      )}
      {error && <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">{error}</p>}
      {swapFailure && (
        <div className="flex flex-col items-start gap-2">
          <p role="alert" className="w-fit max-w-full rounded-2xl bg-pink-50 px-4 py-2.5 text-sm font-semibold break-words text-loss">{swapFailure.message}</p>
          <button
            type="button"
            className="rounded-full bg-ink px-5 py-3 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
            onClick={retryWithFreshQuote}
          >
            Retry with a fresh quote
          </button>
        </div>
      )}
      {txHash && <p className="w-fit max-w-full rounded-2xl bg-gain-50 px-4 py-2.5 font-mono text-sm break-all text-gain">Sent: {txHash}</p>}
      <button
        type="button"
        className="h-14 cursor-pointer rounded-full bg-pink px-8 text-[17px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        disabled={sendDisabled}
        onClick={submit}
      >
        Send gift
      </button>
    </div>
  );
}
