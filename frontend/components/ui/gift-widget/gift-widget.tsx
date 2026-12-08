"use client";
// GiftWidget: send a tokenized stock to a creator, adapted from hantui's bridge-widget.
// A route row (what you pay → the stock they get, joined by a flowing dashed arc), a
// big amount field, an automatic price conversion that re-quotes itself before it goes
// stale, the gift card (theme art, message) and the unlock rule, then one button. After
// the button it becomes a step tracker. Chain work stays outside: the widget takes
// async `getPrice`, `getQuote` and `onGift`, so it renders the same in tests and demos.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowUpRight, Check, Clock3, Flag, Gift, RefreshCw, X, Zap } from "lucide-react";
import { formatUnits, parseUnits } from "viem";

import { THEME_META, ThemeArt } from "@/components/brand/theme-art";
import { PickMenu, type PickOption } from "@/components/ui/pick-menu/pick-menu";
import { UnlockType } from "@/lib/escrow";
import {
  CUSTOM_THEME,
  MAX_MESSAGE_BYTES,
  PAY_TOKEN_DECIMALS,
  STALE_AFTER_SECONDS,
  THEMES,
  byteLength,
  localInputValue,
  parsePayAmount,
  themeError,
} from "@/lib/gift";
import { duration, ease, spring } from "@/lib/motion";
import { cn } from "@/lib/utils";
import { TokenIcon } from "@/lib/web3/icons";

export interface GiftStock {
  symbol: string;
  name: string;
  address: `0x${string}`;
  /** Logo URL, e.g. /logos/apple.svg. */
  logo?: string;
}

export interface GiftPrice {
  /** USD per whole share. */
  price: number;
  /** Feed round time, seconds. */
  updatedAt: number;
  /** The stock token's decimals. */
  decimals: number;
}

export interface GiftQuote {
  /** Raw stock units out for the quoted USDC in. */
  amountOut: bigint;
  stockDecimals: number;
  /** True when the rate is a configured mock, not a pool. */
  mock: boolean;
  /** Fetch time, ms. */
  fetchedAt: number;
}

export type GiftPay = "usdc" | "stock";

export interface GiftRequest {
  pay: GiftPay;
  stock: GiftStock;
  /** Raw amount in the pay asset: 6-dec USDC, or the stock's own decimals. */
  amount: bigint;
  /** Floor on stock out after slippage (USDC only). */
  minStockOut?: bigint;
  cardTheme: string;
  message: string;
  unlockType: UnlockType;
  /** `datetime-local` text (time unlock). */
  unlockAt: string;
  milestoneSpec: string;
}

export type GiftStatus = "idle" | "awaiting-signature" | "sending" | "complete" | "failed";

export interface GiftWidgetProps {
  /** Creator handle the gift goes to, without "@". */
  recipient: string;
  stocks: GiftStock[];
  /** Preselected stock address (a wishlist pick). */
  defaultStock?: string | null;
  /** Whether USDC pay is wired; without it only direct stock gifts show. @default true */
  usdcEnabled?: boolean;
  /** Whether sending a stock the viewer already holds is offered. @default true */
  stockEnabled?: boolean;
  /** USD shortcut chips for USDC pay. @default [5, 10, 25, 50, 100] */
  quickAmounts?: number[];
  getPrice: (stock: GiftStock) => Promise<GiftPrice>;
  getQuote?: (stock: GiftStock, amountIn: bigint) => Promise<GiftQuote>;
  /** Sends the gift. Resolve with the hash once signed; `confirmed` settles on inclusion. */
  onGift: (request: GiftRequest) => Promise<{ txHash: `0x${string}`; confirmed?: Promise<void> }>;
  /** Block explorer base URL for the tx link. */
  explorerUrl?: string;
  /** A setup warning shown above the button, e.g. an unwired escrow. */
  notice?: string;
  className?: string;
}

const USDC = { symbol: "USDC", decimals: PAY_TOKEN_DECIMALS, color: "#2775ca" };
/** Re-quote this long after the last quote, under the 30-second staleness gate. */
const REQUOTE_AFTER_MS = 25_000;
const SLIPPAGE = [50, 100, 200];

const fmtShares = (raw: bigint, decimals: number) => {
  const n = Number(formatUnits(raw, decimals));
  return n === 0 ? "0" : n < 0.0001 ? "<0.0001" : n.toLocaleString("en-US", { maximumFractionDigits: n < 1 ? 4 : 3 });
};
const fmtUsd = (n: number) => n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: n < 1 ? 4 : 2 });

/** Stock logo on a white disc, so marks of any colour sit on any ground. */
function StockIcon({ stock, size = 40 }: { stock: GiftStock; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-white ring-2 ring-ink" style={{ width: size, height: size }}>
      <TokenIcon token={{ symbol: stock.symbol, iconUrl: stock.logo }} size={Math.round(size * 0.56)} />
    </span>
  );
}

function UsdcIcon({ size = 40 }: { size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full ring-2 ring-ink" style={{ width: size, height: size }}>
      <TokenIcon token={USDC} size={size} />
    </span>
  );
}

const PRESETS: { label: string; ms: number }[] = [
  { label: "Right away", ms: 0 },
  { label: "In 1 hour", ms: 3_600_000 },
  { label: "Tomorrow", ms: 86_400_000 },
  { label: "In a week", ms: 604_800_000 },
];

/** See the file comment. */
export function GiftWidget({
  recipient,
  stocks,
  defaultStock,
  usdcEnabled = true,
  stockEnabled = true,
  quickAmounts = [5, 10, 25, 50, 100],
  getPrice,
  getQuote,
  onGift,
  explorerUrl,
  notice,
  className,
}: GiftWidgetProps) {
  const reduceMotion = useReducedMotion() ?? false;
  const canUsdc = usdcEnabled && Boolean(getQuote);

  const [stockAddr, setStockAddr] = useState(
    () => stocks.find((s) => s.address.toLowerCase() === defaultStock?.toLowerCase())?.address ?? stocks[0]?.address,
  );
  const stock = stocks.find((s) => s.address === stockAddr) ?? stocks[0];
  const [pay, setPay] = useState<GiftPay>(canUsdc ? "usdc" : "stock");
  const [amount, setAmount] = useState("");
  const [theme, setTheme] = useState(THEMES[0]);
  const [customTheme, setCustomTheme] = useState("");
  const [message, setMessage] = useState("");
  const [unlockType, setUnlockType] = useState<UnlockType>(UnlockType.TIME);
  const [unlockAt, setUnlockAt] = useState(() => localInputValue(Date.now()));
  const [preset, setPreset] = useState(0);
  const [milestoneSpec, setMilestoneSpec] = useState("");
  const [slippageBps, setSlippageBps] = useState(100);

  const [price, setPrice] = useState<{ key: string; value?: GiftPrice; error?: string } | null>(null);
  const [quote, setQuote] = useState<{ key: string; value?: GiftQuote; error?: string; loading: boolean } | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const [status, setStatus] = useState<GiftStatus>("idle");
  const [txHash, setTxHash] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const [sent, setSent] = useState<{ receive: string; symbol: string } | null>(null);

  // Live price for the chosen stock, re-read when it changes.
  useEffect(() => {
    if (!stock) return;
    let live = true;
    const key = stock.address;
    setPrice({ key });
    getPrice(stock)
      .then((value) => live && setPrice({ key, value }))
      .catch((e: unknown) => live && setPrice({ key, error: e instanceof Error ? e.message : String(e) }));
    return () => {
      live = false;
    };
  }, [stock, getPrice]);

  // Automatic conversion: quote USDC → stock 350 ms after typing stops, and again
  // before the quote ages past the 30-second gate.
  const amountIn = pay === "usdc" ? parsePayAmount(amount) : undefined;
  const quoteKey = stock && amountIn ? `${stock.address}|${amountIn}` : "";
  const quoteAge = quote?.value ? Math.max(0, now - quote.value.fetchedAt) : 0;
  const needsRequote = Boolean(quote?.value) && quoteAge >= REQUOTE_AFTER_MS;
  const quoteRef = useRef(0);
  useEffect(() => {
    if (pay !== "usdc" || !getQuote || !stock || !amountIn || status !== "idle") return;
    if (quote?.key === quoteKey && (quote.loading || quote.error || !needsRequote)) return;
    const ticket = ++quoteRef.current;
    const t = setTimeout(
      () => {
        setQuote((q) => ({ key: quoteKey, value: q?.key === quoteKey ? q.value : undefined, loading: true }));
        getQuote(stock, amountIn)
          .then((value) => ticket === quoteRef.current && setQuote({ key: quoteKey, value, loading: false }))
          .catch(
            (e: unknown) =>
              ticket === quoteRef.current &&
              setQuote({ key: quoteKey, error: e instanceof Error ? e.message : String(e), loading: false }),
          );
      },
      quote?.key === quoteKey ? 0 : 350,
    );
    return () => clearTimeout(t);
  }, [pay, getQuote, stock, amountIn, quoteKey, quote, needsRequote, status]);

  // A one-second clock while a quote is on screen, for the refresh ring.
  useEffect(() => {
    if (pay !== "usdc" || !quote?.value) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [pay, quote?.value]);

  const livePrice = price?.key === stock?.address ? price.value : undefined;
  const priceStale = livePrice ? Math.floor(Date.now() / 1000) - livePrice.updatedAt > STALE_AFTER_SECONDS : false;
  const activeQuote = quote?.key === quoteKey ? quote : null;

  // Shares the creator receives, and the USD value of the gift.
  let receiveRaw: bigint | null = null;
  let receiveDecimals = livePrice?.decimals ?? 18;
  let usdValue: number | null = null;
  let stockAmountRaw: bigint | null = null;
  if (pay === "usdc") {
    if (activeQuote?.value) {
      receiveRaw = activeQuote.value.amountOut;
      receiveDecimals = activeQuote.value.stockDecimals;
    }
    if (amountIn) usdValue = Number(amountIn) / 10 ** PAY_TOKEN_DECIMALS;
  } else if (livePrice && amount.trim()) {
    try {
      const raw = parseUnits(amount.trim(), livePrice.decimals);
      if (raw > 0n) {
        stockAmountRaw = raw;
        receiveRaw = raw;
        usdValue = Number(formatUnits(raw, livePrice.decimals)) * livePrice.price;
      }
    } catch {
      /* unparsable: the button says so */
    }
  }

  const themeValue = theme === CUSTOM_THEME ? customTheme.trim() : theme;
  const messageBytes = byteLength(message);
  const receiveText = receiveRaw !== null ? `${fmtShares(receiveRaw, receiveDecimals)} ${stock?.symbol}` : null;

  const button: { label: string; disabled: boolean; tone?: "error" } = !stock
    ? { label: "Pick a stock", disabled: true }
    : pay === "usdc" && !amountIn
      ? { label: "Enter an amount", disabled: true }
      : pay === "stock" && !amount.trim()
        ? { label: "Enter an amount", disabled: true }
        : pay === "stock" && !livePrice
          ? price?.error
            ? { label: "Price unavailable", disabled: true, tone: "error" }
            : { label: "Loading price…", disabled: true }
          : pay === "stock" && !stockAmountRaw
            ? { label: "Enter an amount", disabled: true }
            : pay === "usdc" && !activeQuote?.value
              ? activeQuote?.error
                ? { label: "No price right now", disabled: true, tone: "error" }
                : { label: "Converting…", disabled: true }
              : messageBytes > MAX_MESSAGE_BYTES
                ? { label: "Message is too long", disabled: true, tone: "error" }
                : themeError(themeValue)
                  ? { label: theme === CUSTOM_THEME && !themeValue ? "Name your theme" : "Theme is too long", disabled: true, tone: "error" }
                  : { label: `Gift ${receiveText ? `≈ ${receiveText}` : stock.symbol} to @${recipient}`, disabled: false };

  async function send() {
    if (button.disabled || !stock) return;
    const amountRaw = pay === "usdc" ? amountIn! : stockAmountRaw!;
    const minStockOut =
      pay === "usdc" && activeQuote?.value
        ? (activeQuote.value.amountOut * BigInt(10_000 - slippageBps)) / 10_000n || 1n
        : undefined;
    setFailure(undefined);
    setTxHash(undefined);
    setSent({ receive: receiveText ?? stock.symbol, symbol: stock.symbol });
    setStatus("awaiting-signature");
    try {
      const { txHash: hash, confirmed } = await onGift({
        pay,
        stock,
        amount: amountRaw,
        minStockOut,
        cardTheme: themeValue,
        message,
        unlockType,
        unlockAt,
        milestoneSpec,
      });
      setTxHash(hash);
      setStatus("sending");
      await confirmed;
      setStatus("complete");
    } catch (e) {
      setFailure(e instanceof Error ? e.message : String(e));
      setStatus("failed");
    }
  }

  function reset() {
    if (status === "complete") {
      setAmount("");
      setMessage("");
      setQuote(null);
    }
    setStatus("idle");
    setFailure(undefined);
  }

  const tracking = status !== "idle";
  const flowing = status === "sending" || status === "awaiting-signature";

  const stockOptions: PickOption[] = stocks.map((s) => ({
    value: s.address,
    label: s.symbol,
    description: s.name,
    icon: <StockIcon stock={s} size={40} />,
    art: <StockIcon stock={s} size={36} />,
  }));
  const payOptions: PickOption[] = [
    ...(canUsdc
      ? [{ value: "usdc", label: "USDC", description: "Converted to the stock for you", icon: <UsdcIcon size={40} />, art: <UsdcIcon size={36} /> }]
      : []),
    ...(stock && stockEnabled
      ? [{ value: "stock", label: stock.symbol, description: `Send ${stock.symbol} you already hold`, icon: <StockIcon stock={stock} size={40} />, art: <StockIcon stock={stock} size={36} /> }]
      : []),
  ];
  const themeOptions: PickOption[] = [...THEMES, CUSTOM_THEME].map((t) => {
    const meta = THEME_META[t === CUSTOM_THEME ? "custom" : t];
    return {
      value: t,
      label: meta.label,
      description: meta.blurb,
      icon: <ThemeArt theme={t === CUSTOM_THEME ? "custom" : t} label={false} className="w-10 rounded-lg" />,
      art: <ThemeArt theme={t === CUSTOM_THEME ? "custom" : t} label={false} className="rounded-[14px]" />,
    };
  });
  const unlockOptions: PickOption[] = [
    {
      value: String(UnlockType.TIME),
      label: "At a time",
      description: "Claimable from a date you pick",
      icon: <span className="grid size-10 place-items-center rounded-full bg-sky text-ink"><Clock3 className="size-5" strokeWidth={2.4} /></span>,
    },
    {
      value: String(UnlockType.MILESTONE),
      label: "On a milestone",
      description: "When @" + recipient + " hits a goal you name",
      icon: <span className="grid size-10 place-items-center rounded-full bg-orange text-ink"><Flag className="size-5" strokeWidth={2.4} /></span>,
    },
  ];

  const swapIn = reduceMotion
    ? { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } }
    : {
        initial: { opacity: 0, y: 12, filter: "blur(4px)" },
        animate: { opacity: 1, y: 0, filter: "blur(0px)" },
        exit: { opacity: 0, y: -8, filter: "blur(4px)" },
      };

  const ringFrac = activeQuote?.value ? Math.min(1, quoteAge / REQUOTE_AFTER_MS) : 0;
  const href = txHash && explorerUrl ? `${explorerUrl.replace(/\/$/, "")}/tx/${txHash}` : undefined;
  const stepLabels =
    pay === "usdc"
      ? ["Confirm in your wallet", `Convert USDC to ${sent?.symbol ?? stock?.symbol} and lock it`, `Gift sent to @${recipient}`]
      : ["Confirm in your wallet", "Lock it in escrow", `Gift sent to @${recipient}`];
  const order: GiftStatus[] = ["awaiting-signature", "sending", "complete"];
  const [failedAt, setFailedAt] = useState(0);
  const [lastStatus, setLastStatus] = useState(status);
  if (status !== lastStatus) {
    if (status === "failed") setFailedAt(Math.max(0, order.indexOf(lastStatus)));
    setLastStatus(status);
  }
  const current = status === "failed" ? failedAt : status === "complete" ? order.length : order.indexOf(status);

  return (
    <motion.div
      layout
      transition={{ layout: reduceMotion ? { duration: 0 } : spring.smooth }}
      style={{ borderRadius: 36 }}
      className={cn("w-full overflow-hidden bg-card p-2.5 text-ink", className)}
    >
      <div className="flex items-center justify-between gap-3 px-3 pt-2 pb-3">
        <p className="display text-[24px] leading-none">
          Gift {stock?.symbol ?? "a stock"} <span className="text-pink">to @{recipient}</span>
        </p>
        <span className="shrink-0 rounded-full bg-ink px-2.5 py-1 font-mono text-[11px] text-paper">Base</span>
      </div>

      {/* Route: what you pay → what they get */}
      <div className="flex items-stretch gap-1 rounded-[28px] bg-paper px-1.5 py-1">
        <PickMenu
          variant="tile"
          label="You pay"
          value={pay}
          options={payOptions}
          onValueChange={(v) => {
            setPay(v as GiftPay);
            setAmount("");
          }}
          disabled={tracking || payOptions.length < 2}
          menuClassName="w-72"
        />
        <div className="relative flex w-20 shrink-0 items-center justify-center sm:w-28" aria-hidden="true">
          <svg viewBox="0 0 112 40" className="absolute inset-x-0 top-1/2 h-10 w-full -translate-y-1/2">
            <path d="M4 26 C 34 2, 78 2, 108 26" fill="none" stroke="var(--color-line)" strokeWidth="3" strokeLinecap="round" />
            <motion.path
              d="M4 26 C 34 2, 78 2, 108 26"
              fill="none"
              stroke={flowing ? "var(--color-pink)" : "var(--color-ink)"}
              strokeOpacity={flowing ? 1 : 0.45}
              strokeWidth="3"
              strokeLinecap="round"
              strokeDasharray="3 10"
              animate={{ strokeDashoffset: [0, -26] }}
              transition={{ duration: flowing ? 0.45 : 1.4, ease: "linear", repeat: reduceMotion ? 0 : Infinity }}
            />
          </svg>
          <motion.span
            className="relative z-10 mt-7 grid size-11 place-items-center rounded-full bg-pink text-white shadow-[0_6px_0_-2px_var(--color-ink)]"
            animate={reduceMotion ? undefined : { rotate: flowing ? [0, -12, 12, 0] : [0, -6, 6, 0] }}
            transition={{ duration: flowing ? 0.6 : 2.4, repeat: Infinity, ease: "easeInOut" }}
          >
            <Gift className="size-5" strokeWidth={2.4} />
          </motion.span>
        </div>
        <PickMenu
          variant="tile"
          label={`@${recipient} gets`}
          value={stock?.address ?? ""}
          options={stockOptions}
          onValueChange={(v) => {
            setStockAddr(v as `0x${string}`);
            if (pay === "stock") setAmount("");
          }}
          disabled={tracking}
          menuClassName="w-72"
        />
      </div>

      <AnimatePresence mode="popLayout" initial={false}>
        {!tracking ? (
          <motion.div
            key="form"
            variants={swapIn}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: duration.base, ease: ease.out }}
            className="flex flex-col gap-2.5 pt-2.5"
          >
            {/* Amount */}
            <div className="rounded-[28px] border-2 border-ink bg-card p-4 transition-[border-color,box-shadow] focus-within:border-pink focus-within:shadow-[0_0_0_4px_var(--color-pink-50)]">
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="gift-amount" className="text-[13px] font-bold">
                  {pay === "usdc" ? "You pay" : `You send (${stock?.symbol} shares)`}
                </label>
                {livePrice ? (
                  <span className="font-mono text-[11.5px] text-text-secondary">
                    1 {stock?.symbol} = {fmtUsd(livePrice.price)}
                    <span className={cn("ml-1.5 rounded-full px-1.5 py-0.5", priceStale ? "bg-yellow-200 text-ink" : "bg-gain-50 text-gain")}>
                      {priceStale ? "last close" : "live"}
                    </span>
                  </span>
                ) : price?.error ? (
                  <span className="font-mono text-[11.5px] text-loss">price unavailable</span>
                ) : (
                  <span className="h-4 w-28 animate-pulse rounded-full bg-paper-2" />
                )}
              </div>
              <div className="mt-2 flex items-center gap-3">
                {pay === "usdc" ? <span className="display text-[40px] leading-none text-ink/35">$</span> : null}
                <input
                  id="gift-amount"
                  value={amount}
                  onChange={(e) => {
                    const cleaned = e.target.value.replace(/,/g, ".").replace(/[^\d.]/g, "");
                    const [i, ...rest] = cleaned.split(".");
                    setAmount(rest.length ? `${i}.${rest.join("").slice(0, pay === "usdc" ? 2 : 8)}` : i);
                  }}
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0"
                  className="display w-full min-w-0 bg-transparent text-[40px] leading-none text-ink outline-none placeholder:text-ink/25"
                />
                <span className="inline-flex h-11 shrink-0 items-center gap-2 rounded-full bg-paper py-1 pr-3.5 pl-1.5 text-[15px] font-bold">
                  {pay === "usdc" ? <UsdcIcon size={30} /> : stock ? <StockIcon stock={stock} size={30} /> : null}
                  {pay === "usdc" ? "USDC" : stock?.symbol}
                </span>
              </div>
              <div className="mt-3 flex min-h-8 flex-wrap items-center justify-between gap-2">
                <p className="font-mono text-[12.5px] text-text-secondary">
                  {usdValue !== null ? `≈ ${fmtUsd(usdValue)}` : pay === "usdc" ? "USD stablecoin on Base" : ""}
                </p>
                {pay === "usdc" ? (
                  <div className="flex flex-wrap gap-1.5">
                    {quickAmounts.map((amt) => (
                      <button
                        key={amt}
                        type="button"
                        aria-pressed={amount === String(amt)}
                        onClick={() => setAmount(String(amt))}
                        className="h-8 cursor-pointer rounded-full bg-paper px-3 font-mono text-[12.5px] font-medium transition-[background-color,transform] outline-none hover:bg-yellow focus-visible:ring-3 focus-visible:ring-pink/40 active:scale-95 aria-pressed:bg-ink aria-pressed:text-paper"
                      >
                        ${amt}
                      </button>
                    ))}
                  </div>
                ) : null}
              </div>
            </div>

            {/* Conversion */}
            {pay === "usdc" && amountIn ? (
              <div className="rounded-[24px] bg-lilac px-4 py-3.5 text-[13.5px]">
                <div className="flex items-center justify-between gap-3">
                  <span className="font-semibold">@{recipient} receives</span>
                  {activeQuote?.value ? (
                    <motion.span
                      key={activeQuote.value.fetchedAt}
                      initial={reduceMotion ? false : { opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      className="display text-[20px] tabular"
                    >
                      ≈ {receiveText}
                    </motion.span>
                  ) : activeQuote?.error ? (
                    <span className="font-semibold text-loss">no quote</span>
                  ) : (
                    <span className="h-6 w-32 animate-pulse rounded-full bg-white/60" />
                  )}
                </div>
                {activeQuote?.error ? (
                  <p role="alert" className="mt-2 font-mono text-[12px] break-words text-loss">
                    {activeQuote.error}
                  </p>
                ) : (
                  <dl className="mt-2.5 space-y-1.5 border-t-2 border-dashed border-ink/15 pt-2.5 text-[12.5px]">
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-text-secondary">Converted</dt>
                      <dd className="flex items-center gap-1.5 font-mono">
                        <Zap className="size-3.5 text-pink" aria-hidden="true" />
                        automatically, in the same transaction
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-text-secondary">Max slippage</dt>
                      <dd className="flex gap-1">
                        {SLIPPAGE.map((bps) => (
                          <button
                            key={bps}
                            type="button"
                            aria-pressed={slippageBps === bps}
                            onClick={() => setSlippageBps(bps)}
                            className="h-6 cursor-pointer rounded-full bg-white px-2 font-mono text-[11.5px] outline-none focus-visible:ring-3 focus-visible:ring-pink/40 aria-pressed:bg-ink aria-pressed:text-paper"
                          >
                            {bps / 100}%
                          </button>
                        ))}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-3">
                      <dt className="text-text-secondary">Price refresh</dt>
                      <dd className="flex items-center gap-1.5 font-mono">
                        {activeQuote?.value?.mock ? <span className="rounded-full bg-yellow px-1.5 text-[11px]">mock rate</span> : null}
                        <svg viewBox="0 0 20 20" className="size-4 -rotate-90" aria-hidden="true">
                          <circle cx="10" cy="10" r="7.5" fill="none" stroke="var(--color-white)" strokeWidth="3" />
                          <circle
                            cx="10"
                            cy="10"
                            r="7.5"
                            fill="none"
                            stroke="var(--color-pink)"
                            strokeWidth="3"
                            strokeDasharray={`${(1 - ringFrac) * 47.1} 47.1`}
                            strokeLinecap="round"
                          />
                        </svg>
                        {activeQuote?.loading ? (
                          <span className="inline-flex items-center gap-1">
                            <RefreshCw className="size-3 animate-spin" aria-hidden="true" />
                            updating
                          </span>
                        ) : (
                          `in ${Math.max(0, Math.ceil((REQUOTE_AFTER_MS - quoteAge) / 1000))}s`
                        )}
                      </dd>
                    </div>
                  </dl>
                )}
              </div>
            ) : null}

            {/* Gift card */}
            <div className="grid gap-3 rounded-[28px] bg-paper p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <div className="flex flex-col gap-2">
                <ThemeArt
                  theme={theme === CUSTOM_THEME ? "custom" : theme}
                  caption={message.trim() || undefined}
                  badge={receiveText ?? undefined}
                  className="rounded-[22px] shadow-[0_10px_0_-4px_rgb(38_23_46/0.18)]"
                />
                <p className="px-1 text-[12px] font-medium text-text-secondary">Card preview: what @{recipient} sees on claim and on stream.</p>
              </div>
              <div className="flex min-w-0 flex-col gap-2.5">
                <PickMenu
                  label="Card theme"
                  value={theme}
                  options={themeOptions}
                  onValueChange={setTheme}
                  layout="grid"
                  menuClassName="w-[min(26rem,calc(100vw-2rem))]"
                />
                {theme === CUSTOM_THEME ? (
                  <input
                    aria-label="Custom theme"
                    value={customTheme}
                    onChange={(e) => setCustomTheme(e.target.value)}
                    placeholder="e.g. tendies"
                    className="h-11 rounded-[16px] border-2 border-ink bg-card px-3.5 text-[15px] font-semibold outline-none placeholder:font-medium placeholder:text-ink/35 focus:border-pink"
                  />
                ) : null}
                <div className="relative">
                  <label htmlFor="gift-message" className="sr-only">
                    Message
                  </label>
                  <textarea
                    id="gift-message"
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    rows={4}
                    placeholder={`Say something to @${recipient}…`}
                    className="w-full resize-none rounded-[20px] border-2 border-ink bg-card px-4 pt-3 pb-7 text-[15px] font-semibold outline-none placeholder:font-medium placeholder:text-ink/35 focus:border-pink"
                  />
                  <span
                    className={cn(
                      "absolute right-3.5 bottom-2.5 font-mono text-[11px]",
                      messageBytes > MAX_MESSAGE_BYTES ? "text-loss" : "text-muted-foreground",
                    )}
                  >
                    {messageBytes}/{MAX_MESSAGE_BYTES}
                  </span>
                </div>
              </div>
            </div>

            {/* Unlock */}
            <div className="flex flex-col gap-2.5 rounded-[28px] bg-paper p-3">
              <PickMenu
                label="Unlocks"
                value={String(unlockType)}
                options={unlockOptions}
                onValueChange={(v) => setUnlockType(Number(v) as UnlockType)}
              />
              {unlockType === UnlockType.TIME ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  {PRESETS.map((p, i) => (
                    <button
                      key={p.label}
                      type="button"
                      aria-pressed={preset === i}
                      onClick={() => {
                        setPreset(i);
                        setUnlockAt(localInputValue(Date.now() + p.ms));
                      }}
                      className="h-9 cursor-pointer rounded-full bg-card px-3.5 text-[13px] font-bold outline-none transition-colors hover:bg-yellow focus-visible:ring-3 focus-visible:ring-pink/40 aria-pressed:bg-ink aria-pressed:text-paper"
                    >
                      {p.label}
                    </button>
                  ))}
                  <label className="ml-auto flex h-9 items-center gap-2 rounded-full bg-card pr-1 pl-3.5 text-[12px] font-bold">
                    <span className="sr-only">Unlock at</span>
                    <Clock3 className="size-3.5" aria-hidden="true" />
                    <input
                      type="datetime-local"
                      value={unlockAt}
                      onChange={(e) => {
                        setPreset(-1);
                        setUnlockAt(e.target.value);
                      }}
                      className="h-8 rounded-full bg-transparent pr-2 font-mono text-[12px] outline-none focus:bg-pink-50"
                    />
                  </label>
                </div>
              ) : (
                <input
                  aria-label="Milestone"
                  value={milestoneSpec}
                  onChange={(e) => setMilestoneSpec(e.target.value)}
                  placeholder="e.g. 10k followers on Twitch"
                  className="h-11 rounded-[16px] border-2 border-ink bg-card px-3.5 text-[15px] font-semibold outline-none placeholder:font-medium placeholder:text-ink/35 focus:border-pink"
                />
              )}
            </div>

            {notice ? (
              <p className="rounded-[20px] bg-yellow-200 px-4 py-2.5 text-[13px] font-semibold break-words">{notice}</p>
            ) : null}

            <button
              type="button"
              disabled={button.disabled}
              onClick={() => void send()}
              className={cn(
                "h-16 w-full cursor-pointer rounded-full px-6 text-[18px] font-bold outline-none transition-[background-color,transform] duration-150 focus-visible:ring-4 focus-visible:ring-pink/40 active:scale-[0.98] disabled:cursor-not-allowed disabled:active:scale-100",
                button.disabled
                  ? button.tone === "error"
                    ? "bg-pink-50 text-loss"
                    : "bg-paper-2 text-ink/55"
                  : "bg-pink text-white hover:bg-pink-700",
              )}
            >
              {button.label}
            </button>
          </motion.div>
        ) : (
          <motion.div
            key="tracker"
            variants={swapIn}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={{ duration: duration.base, ease: ease.out }}
            className="px-3 pt-5 pb-3"
          >
            <p className="display text-[30px] leading-none">
              {status === "complete" ? "Gift sent!" : status === "failed" ? "That didn't go through" : `Sending ${sent?.receive ?? ""}`}
            </p>
            <ol className="mt-5 flex flex-col">
              {stepLabels.map((label, i) => {
                const done = i < current || status === "complete";
                const failed = status === "failed" && i === current;
                const now_ = i === current && status !== "complete" && !failed;
                return (
                  <li key={label} className="relative flex gap-3 pb-5 last:pb-0">
                    {i < stepLabels.length - 1 ? (
                      <span className="absolute top-9 bottom-1 left-[17px] w-[3px] overflow-hidden rounded-full bg-paper-2" aria-hidden="true">
                        <motion.span
                          className="absolute inset-0 origin-top bg-pink"
                          initial={false}
                          animate={{ scaleY: done ? 1 : 0 }}
                          transition={{ duration: reduceMotion ? 0 : 0.4, ease: ease.out }}
                        />
                      </span>
                    ) : null}
                    <span
                      aria-hidden="true"
                      className={cn(
                        "relative grid size-9 shrink-0 place-items-center rounded-full border-[3px] transition-colors",
                        done && "border-pink bg-pink text-white",
                        failed && "border-loss bg-loss text-white",
                        now_ && "border-pink bg-card text-pink",
                        !done && !failed && !now_ && "border-paper-2 text-muted-foreground",
                      )}
                    >
                      {done ? (
                        <Check className="size-4" strokeWidth={3.2} />
                      ) : failed ? (
                        <X className="size-4" strokeWidth={3.2} />
                      ) : now_ ? (
                        <svg className="size-4 animate-spin motion-reduce:animate-pulse" viewBox="0 0 24 24" fill="none">
                          <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
                        </svg>
                      ) : (
                        <span className="font-mono text-[12px]">{i + 1}</span>
                      )}
                    </span>
                    <div className="min-w-0 flex-1 pt-1.5">
                      <p className={cn("text-[15px]", done || now_ ? "font-bold" : "font-medium text-muted-foreground")}>
                        {label}
                        <span className="sr-only">{done ? ", done" : failed ? ", failed" : now_ ? ", in progress" : ", waiting"}</span>
                      </p>
                      {failed ? <p className="mt-1 text-[13px] font-medium break-words text-loss">{failure}</p> : null}
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
              {href ? (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-[14px] font-bold underline decoration-pink decoration-2 underline-offset-4"
                >
                  View transaction
                  <ArrowUpRight className="size-4" aria-hidden="true" />
                </a>
              ) : (
                <span />
              )}
              {status === "complete" || status === "failed" ? (
                <button
                  type="button"
                  onClick={reset}
                  className="inline-flex h-12 cursor-pointer items-center rounded-full bg-ink px-6 text-[15px] font-bold text-paper outline-none hover:bg-pink focus-visible:ring-4 focus-visible:ring-pink/40"
                >
                  {status === "complete" ? "Gift again" : "Try again"}
                </button>
              ) : null}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
      <span className="sr-only" role="status" aria-live="polite">
        {tracking ? (status === "complete" ? "Gift sent" : status === "failed" ? `Gift failed. ${failure}` : stepLabels[current] ?? "") : ""}
      </span>
    </motion.div>
  );
}

