"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { Wallet } from "lucide-react";

import { IconBadge } from "../brand/brand";
import { TokenBalanceList, type TokenBalance } from "../ui/token-balance-list/token-balance-list";
import { readAccountBalances, type AccountBalances } from "../../lib/balances";
import { getPayTokenAddress } from "../../lib/chain";
import { BALANCES_CHANGED_EVENT, requestFaucet } from "../../lib/faucet";
import { cleanStockName, getFeaturedStocks, stockLogo } from "../../lib/registry";
import type { Session } from "../../lib/session";

const USDC_DECIMALS = 6;
/** 1.00 USD in 8-decimal USD units. */
const USDC_PRICE_USD = 100_000_000n;
const FALLBACK_STOCK_DECIMALS = 18;

type Notice = { kind: "ok" | "info" | "error"; text: string };

function buildWalletItems(balances: AccountBalances | undefined): TokenBalance[] {
  if (!balances) return [];
  const payToken = getPayTokenAddress();
  const items: TokenBalance[] = [
    {
      token: {
        symbol: "mockUSDC",
        name: "Test USDC",
        decimals: USDC_DECIMALS,
        address: payToken,
        iconUrl: "/logos/usdc.svg",
        color: "#2775ca",
        price: USDC_PRICE_USD,
      },
      balance: balances.usdc,
    },
  ];

  if (balances.stocks) {
    for (const s of balances.stocks) {
      if (s.balance <= 0n) continue;
      items.push({
        token: {
          symbol: s.symbol,
          name: cleanStockName(s.name),
          decimals: s.decimals,
          address: s.address,
          iconUrl: stockLogo(s.symbol),
          price: s.price,
        },
        balance: s.balance,
      });
    }
  } else if (balances.stock > 0n) {
    const primary = getFeaturedStocks()[0];
    if (primary) {
      items.push({
        token: {
          symbol: primary.symbol,
          name: cleanStockName(primary.name),
          decimals: FALLBACK_STOCK_DECIMALS,
          address: primary.address,
          iconUrl: stockLogo(primary.symbol),
        },
        balance: balances.stock,
      });
    }
  }

  return items;
}

/** Test-money wallet: balances via TokenBalanceList plus the one-time test USDC faucet. */
export function WalletCard({ session }: { session: Session }) {
  const wallet = session.user?.wallet;
  const [balances, setBalances] = useState<AccountBalances>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice>();

  const load = useCallback(async () => {
    if (!wallet) return;
    try {
      setBalances(await readAccountBalances(wallet));
    } catch {
      // Keep the last known balances; the next change event retries.
    }
  }, [wallet]);

  useEffect(() => {
    void load();
    window.addEventListener(BALANCES_CHANGED_EVENT, load);
    return () => window.removeEventListener(BALANCES_CHANGED_EVENT, load);
  }, [load]);

  async function claim() {
    setBusy(true);
    setNotice(undefined);
    try {
      // A granted result fires BALANCES_CHANGED_EVENT, which refetches above.
      const result = await requestFaucet(session.getAccessToken);
      if (result.status === "granted") setNotice({ kind: "ok", text: "Sent 50 test USDC to your account." });
      else if (result.status === "already-claimed")
        setNotice({ kind: "info", text: "Your 50 test USDC was already sent to this account." });
      else setNotice({ kind: "error", text: result.error });
    } catch (err) {
      setNotice({ kind: "error", text: err instanceof Error ? err.message : "faucet failed" });
    } finally {
      setBusy(false);
    }
  }

  const items = useMemo(() => buildWalletItems(balances), [balances]);
  const short = wallet ? `${wallet.slice(0, 6)}…${wallet.slice(-4)}` : "";

  return (
    <section className="sr-rise rounded-[36px] bg-card p-6 sm:p-8">
      <div className="flex gap-4">
        <IconBadge icon={Wallet} tone="yellow" size={52} />
        <div className="min-w-0">
          <h2 className="display text-[28px] leading-tight text-ink">Your wallet</h2>
          {wallet && <p className="mt-1.5 font-mono text-[13px] font-medium text-text-secondary">{short}</p>}
        </div>
      </div>

      {session.authenticated && session.user === null ? (
        <p className="mt-6 text-[14.5px] font-semibold text-text-secondary">Setting up your account…</p>
      ) : (
        <>
          <TokenBalanceList
            items={items}
            loading={!balances && Boolean(wallet)}
            className="mt-6 max-w-none shadow-none"
          />

          <div className="mt-5 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void claim()}
              disabled={busy}
              className="inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-60"
            >
              Get 50 test USDC
            </button>
            {notice?.kind === "error" ? (
              <p role="alert" className="w-fit rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss">
                {notice.text}
              </p>
            ) : (
              notice && <p className="text-sm font-semibold text-text-secondary">{notice.text}</p>
            )}
          </div>
        </>
      )}
    </section>
  );
}
