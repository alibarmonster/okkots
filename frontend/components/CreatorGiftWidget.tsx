"use client";
// Wires the GiftWidget to the chain for a creator page: feed prices and USDC → stock
// quotes from lib/escrow and lib/swap, and the gift itself as one escrow transaction
// (createGiftWithSwap for USDC, which converts and locks atomically; depositGift for a
// stock the viewer already holds), sent through the injected wallet.
import { useCallback, useMemo } from "react";

import { GiftWidget, type GiftRequest, type GiftStock } from "./ui/gift-widget/gift-widget";
import { findEscrowAddress, getChainId, getEscrowAddress, getPayTokenAddress, type Address } from "../lib/chain";
import { encodeCreateGiftWithSwap, encodeDepositGift, readFeedPrice } from "../lib/escrow";
import { buildDepositParams, connectWallet, sendTransaction } from "../lib/gift";
import {
  DEFAULT_POOL_FEE,
  SWAP_DEADLINE_SECONDS,
  SWAP_FAILURE_MESSAGES,
  classifySwapFailure,
  quoteUsdcToStock,
  waitForTx,
} from "../lib/swap";

/** Logo files under public/logos, by ticker. */
const LOGOS: Record<string, string> = {
  AAPLc: "/logos/apple.svg",
  AAPLt: "/logos/apple.svg",
  NVDAc: "/logos/nvidia.svg",
  MSFTc: "/logos/microsoft.svg",
  GOOGLc: "/logos/google.svg",
  COINc: "/logos/coinbase.svg",
  METAc: "/logos/meta.svg",
  NFLXc: "/logos/netflix.svg",
};

function explorerFor(chainId: number) {
  if (chainId === 8453) return "https://basescan.org";
  if (chainId === 84532) return "https://sepolia.basescan.org";
  return undefined;
}

export interface CreatorGiftWidgetProps {
  platform: string;
  handle: string;
  stocks: { symbol: string; name: string; address: Address }[];
  quickAmounts?: number[];
  wishlist?: Address | null;
}

/** See the file comment. */
export default function CreatorGiftWidget({ platform, handle, stocks, quickAmounts, wishlist }: CreatorGiftWidgetProps) {
  const payToken = getPayTokenAddress();
  const escrowConfigured = Boolean(findEscrowAddress());
  const giftStocks: GiftStock[] = useMemo(
    () => stocks.map((s) => ({ ...s, name: s.name.replace(/ · (Tokenized|Test)$/, ""), logo: LOGOS[s.symbol] })),
    [stocks],
  );

  const getPrice = useCallback((stock: GiftStock) => readFeedPrice(stock.address), []);
  const getQuote = useCallback(
    (stock: GiftStock, amountIn: bigint) =>
      quoteUsdcToStock({ tokenIn: payToken!, tokenOut: stock.address, amountIn, fee: DEFAULT_POOL_FEE }),
    [payToken],
  );

  const onGift = useCallback(
    async (req: GiftRequest) => {
      if (!window.ethereum) throw new Error("No wallet found. Install a browser wallet to send a gift.");
      try {
        const from = await connectWallet();
        const nowSec = BigInt(Math.floor(Date.now() / 1000));
        const fields = {
          token: req.stock.address,
          platform,
          handle,
          cardTheme: req.cardTheme,
          message: req.message,
          unlockType: req.unlockType,
          unlockAt: req.unlockAt,
          milestoneSpec: req.milestoneSpec,
        };
        const data =
          req.pay === "usdc"
            ? encodeCreateGiftWithSwap(buildDepositParams({ ...fields, amount: 0n }, nowSec), {
                tokenIn: payToken!,
                amountIn: req.amount,
                minStockOut: req.minStockOut ?? 1n,
                fee: DEFAULT_POOL_FEE,
                deadline: nowSec + BigInt(SWAP_DEADLINE_SECONDS),
              })
            : encodeDepositGift(buildDepositParams({ ...fields, amount: req.amount }, nowSec));
        const txHash = await sendTransaction(from, getEscrowAddress(), data);
        const confirmed = waitForTx(txHash).catch((e: unknown) => {
          const kind = classifySwapFailure(e);
          throw new Error(kind ? SWAP_FAILURE_MESSAGES[kind] : e instanceof Error ? e.message : String(e));
        });
        return { txHash, confirmed };
      } catch (e) {
        const kind = classifySwapFailure(e);
        throw new Error(kind ? SWAP_FAILURE_MESSAGES[kind] : e instanceof Error ? e.message : String(e));
      }
    },
    [platform, handle, payToken],
  );

  return (
    <GiftWidget
      recipient={handle}
      stocks={giftStocks}
      defaultStock={wishlist}
      usdcEnabled={Boolean(payToken) && escrowConfigured}
      quickAmounts={quickAmounts}
      getPrice={getPrice}
      getQuote={payToken ? getQuote : undefined}
      onGift={onGift}
      explorerUrl={explorerFor(getChainId())}
      notice={escrowConfigured ? undefined : "Gifts aren't wired on this deployment yet (no escrow address), so sending will fail."}
    />
  );
}
