"use client";
// Wires the GiftWidget to the chain for a creator page: feed prices and USDC → stock
// quotes from lib/escrow and lib/swap. A USDC gift goes gasless from either payer (the
// signed-in account or an injected wallet): sign a permit + SwapGiftAuth, POST /api/gift,
// and the relayer converts and locks atomically. A stock the viewer already holds is sent
// as a depositGift transaction through the injected wallet only.
import { useCallback, useMemo } from "react";

import { GiftWidget, type GiftRequest, type GiftStock } from "./ui/gift-widget/gift-widget";
import { assertPayBalance } from "../lib/balances";
import { sendGaslessGift } from "../lib/gasless-gift";
import { ensureInjectedChain, injectedSigner } from "../lib/injected";
import type { SignTypedData } from "../lib/typed-data";
import { findEscrowAddress, getChainId, getEscrowAddress, getPayTokenAddress, type Address } from "../lib/chain";
import { encodeDepositGift, readFeedPrice } from "../lib/escrow";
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

/** Who pays: the signed-in account's embedded wallet (gasless only) or an injected browser wallet. */
export type GiftPayer = { kind: "account"; wallet: Address; sign: SignTypedData } | { kind: "injected" };

export interface CreatorGiftWidgetProps {
  payer: GiftPayer;
  platform: string;
  handle: string;
  stocks: { symbol: string; name: string; address: Address }[];
  quickAmounts?: number[];
  wishlist?: Address | null;
}

/** See the file comment. */
export default function CreatorGiftWidget({ platform, handle, stocks, quickAmounts, wishlist, payer }: CreatorGiftWidgetProps) {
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
      try {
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
        let txHash: `0x${string}`;
        if (payer.kind === "account" && (req.pay !== "usdc" || !payToken || !escrowConfigured)) {
          throw new Error("Test-USDC gifts aren't wired on this deployment yet, so sending from your account is unavailable.");
        }
        if (req.pay === "usdc") {
          let from: Address;
          let sign: SignTypedData;
          if (payer.kind === "account") {
            from = payer.wallet;
            await assertPayBalance(from, req.amount, "account");
            sign = payer.sign;
          } else {
            if (!window.ethereum) throw new Error("No wallet found. Install a browser wallet to send a gift.");
            await ensureInjectedChain(window.ethereum, getChainId());
            from = await connectWallet();
            await assertPayBalance(from, req.amount, "wallet");
            sign = injectedSigner(window.ethereum, from);
          }
          txHash = await sendGaslessGift(
            {
              donor: from,
              deposit: buildDepositParams({ ...fields, amount: 0n }, nowSec),
              swap: {
                tokenIn: payToken!,
                amountIn: req.amount,
                minStockOut: req.minStockOut ?? 1n,
                fee: DEFAULT_POOL_FEE,
                deadline: nowSec + BigInt(SWAP_DEADLINE_SECONDS),
              },
            },
            sign,
          );
        } else {
          if (!window.ethereum) throw new Error("No wallet found. Install a browser wallet to send a gift.");
          const from = await connectWallet();
          const data = encodeDepositGift(buildDepositParams({ ...fields, amount: req.amount }, nowSec));
          txHash = await sendTransaction(from, getEscrowAddress(), data);
        }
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
    [platform, handle, payToken, escrowConfigured, payer],
  );

  return (
    <GiftWidget
      recipient={handle}
      stocks={giftStocks}
      defaultStock={wishlist}
      usdcEnabled={Boolean(payToken) && escrowConfigured}
      stockEnabled={payer.kind === "injected"}
      quickAmounts={quickAmounts}
      getPrice={getPrice}
      getQuote={payToken ? getQuote : undefined}
      onGift={onGift}
      explorerUrl={explorerFor(getChainId())}
      notice={escrowConfigured ? undefined : "Gifts aren't wired on this deployment yet (no escrow address), so sending will fail."}
    />
  );
}
