"use client";

import { useEffect, useState } from "react";
import { formatUnits } from "viem";
import QRCode from "react-qr-code";

import CreatorGiftWidget from "./CreatorGiftWidget";
import { readAccountBalances } from "../lib/balances";
import type { Address } from "../lib/chain";
import { walletDeepLinks } from "../lib/deeplinks";
import { getFeaturedStocks, OKKOTS_PLATFORM } from "../lib/registry";
import { useSession } from "../lib/session";

export interface GiftPaySectionProps {
  username: string;
  wishlist: Address | null;
}

/** The pay path for a gift page: the signed-in account, an injected wallet, or a wallet-app hand-off. */
export default function GiftPaySection({ username, wishlist }: GiftPaySectionProps) {
  const session = useSession();
  const user = session.user;
  const wallet = user?.wallet;
  const [usdc, setUsdc] = useState<bigint | null>(null);
  const [noWallet, setNoWallet] = useState(false);

  useEffect(() => {
    setNoWallet(!window.ethereum);
  }, []);

  useEffect(() => {
    if (!wallet) return;
    let live = true;
    setUsdc(null);
    readAccountBalances(wallet)
      .then((b) => live && setUsdc(b.usdc))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [wallet]);

  const widgetProps = {
    platform: OKKOTS_PLATFORM,
    handle: username,
    stocks: getFeaturedStocks(),
    wishlist,
  };

  if (session.authenticated && !user) {
    return (
      <p role="status" className="rounded-[28px] bg-card p-6 text-[15px] font-semibold text-ink">
        Setting up your account…
      </p>
    );
  }

  if (user) {
    return (
      <div className="flex flex-col gap-3">
        <p className="px-2 font-mono text-[13px] text-text-secondary">
          Paying from your okkots account
          {usdc !== null ? ` · $${Number(formatUnits(usdc, 6)).toFixed(2)} test USDC` : ""}
        </p>
        <CreatorGiftWidget {...widgetProps} payer={{ kind: "account", wallet: user.wallet, sign: session.signTypedData }} />
      </div>
    );
  }

  const pageUrl = `${window.location.origin}/${username}`;
  const links = walletDeepLinks(pageUrl);
  return (
    <div className="flex flex-col gap-3">
      <CreatorGiftWidget {...widgetProps} payer={{ kind: "injected" }} />
      <button
        type="button"
        onClick={() => void session.login()}
        className="inline-flex h-12 w-fit cursor-pointer items-center self-center rounded-full bg-ink px-6 text-[15px] font-bold text-paper transition-colors hover:bg-pink"
      >
        Sign in with email
      </button>
      {noWallet ? (
        <div className="flex flex-col items-start gap-3 rounded-[28px] bg-card p-6">
          <h2 className="text-[17px] font-bold text-ink">Pay from a wallet app</h2>
          <div data-testid="wallet-qr" className="hidden rounded-2xl bg-white p-3 md:block">
            <QRCode value={pageUrl} size={144} />
          </div>
          <div className="flex flex-wrap gap-2">
            <a href={links.metamask} className="inline-flex h-11 items-center rounded-full bg-yellow px-5 text-[14px] font-bold text-ink">
              Open in MetaMask
            </a>
            <a href={links.coinbase} className="inline-flex h-11 items-center rounded-full bg-yellow px-5 text-[14px] font-bold text-ink">
              Open in Coinbase Wallet
            </a>
          </div>
          <p className="text-[13px] font-medium text-text-secondary">Your wallet needs mockUSDC on Base Sepolia.</p>
        </div>
      ) : null}
    </div>
  );
}
