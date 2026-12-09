"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Gift,
  LayoutDashboard,
  Menu,
  MonitorPlay,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";

import { getChainId, getPayTokenAddress, type Address } from "../../lib/chain";
import { readStockBalance } from "../../lib/swap";
import { BALANCES_CHANGED_EVENT } from "../../lib/faucet";
import type { Chain } from "../../lib/web3/types";
import { AccountDropdown } from "../ui/account-dropdown/account-dropdown";
import type { Session } from "../../lib/session";

export type StudioTab = "overview" | "gifts" | "overlay" | "positions" | "profile";

interface NavItem {
  id: StudioTab;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_GROUPS: { group: string; items: NavItem[] }[] = [
  {
    group: "Creator",
    items: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "gifts", label: "Incoming gifts", icon: Gift },
      { id: "overlay", label: "Overlay", icon: MonitorPlay },
    ],
  },
  {
    group: "Escrow",
    items: [{ id: "positions", label: "Sent & refunds", icon: Wallet }],
  },
  {
    group: "Settings",
    items: [{ id: "profile", label: "Profile & link", icon: SlidersHorizontal }],
  },
];

const TAB_LABELS: Record<StudioTab, string> = {
  overview: "Overview",
  gifts: "Incoming gifts",
  overlay: "Overlay",
  positions: "Sent & refunds",
  profile: "Profile & link",
};

const ALL_TABS: StudioTab[] = ["overview", "gifts", "overlay", "positions", "profile"];

export interface StudioShellProps {
  activeTab: StudioTab;
  /** Tabs to offer in the nav; defaults to all five. */
  tabs?: StudioTab[];
  onTabChange: (tab: StudioTab) => void;
  handle?: string;
  creatorHref?: string;
  pendingCount?: number;
  session: Session;
  wallet?: Address;
  children: ReactNode;
}

const BASE_SEPOLIA: Chain = { id: 84532, name: "Base Sepolia", shortName: "Base Sepolia", explorerUrl: "https://sepolia.basescan.org", iconUrl: "/logos/base.svg" };
const BASE: Chain = { id: 8453, name: "Base", shortName: "Base", explorerUrl: "https://basescan.org", iconUrl: "/logos/base.svg" };

function chainFor(id: number): Chain | undefined {
  if (id === 84532) return BASE_SEPOLIA;
  if (id === 8453) return BASE;
  return undefined;
}

/** mockUSDC (6 decimals) as the dropdown's 8-decimal USD; reloads when balances change. */
function useUsdBalance(wallet: Address | undefined): { balance?: bigint; loading: boolean; failed: boolean } {
  const [state, setState] = useState<{ balance?: bigint; loading: boolean; failed: boolean }>({
    loading: Boolean(wallet),
    failed: false,
  });
  useEffect(() => {
    if (!wallet) {
      setState({ loading: false, failed: false });
      return;
    }
    let live = true;
    let latest = 0;
    setState({ loading: true, failed: false });
    const load = () => {
      const id = ++latest;
      const payToken = getPayTokenAddress();
      (payToken ? readStockBalance(payToken, wallet) : Promise.resolve(0n))
        .then((usdc) => {
          if (live && id === latest) setState({ balance: usdc * 100n, loading: false, failed: false });
        })
        .catch(() => {
          if (live && id === latest) setState({ loading: false, failed: true });
        });
    };
    load();
    window.addEventListener(BALANCES_CHANGED_EVENT, load);
    return () => {
      live = false;
      window.removeEventListener(BALANCES_CHANGED_EVENT, load);
    };
  }, [wallet]);
  return state;
}

function NavList({
  activeTab,
  tabs,
  pendingCount,
  onSelect,
}: {
  activeTab: StudioTab;
  tabs: StudioTab[];
  pendingCount?: number;
  onSelect: (tab: StudioTab) => void;
}) {
  return (
    <nav aria-label="Studio" className="space-y-5">
      {NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => tabs.includes(item.id)) }))
        .filter((group) => group.items.length > 0)
        .map((group) => (
        <div key={group.group}>
          <p className="px-2 font-mono text-[11px] tracking-[0.06em] text-muted-foreground uppercase">
            {group.group}
          </p>
          <ul className="mt-1.5 space-y-0.5">
            {group.items.map((item) => {
              const active = activeTab === item.id;
              const Icon = item.icon;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelect(item.id)}
                    className={`flex h-9 w-full cursor-pointer items-center gap-2.5 rounded-md px-2 text-left text-sm font-medium transition-colors ${
                      active
                        ? "bg-paper-2 text-ink"
                        : "text-text-secondary hover:bg-paper-2/70 hover:text-ink"
                    }`}
                  >
                    <Icon className="size-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                    {item.id === "gifts" && pendingCount !== undefined && pendingCount > 0 ? (
                      <span className="ml-auto rounded-full bg-pink-50 px-2 py-0.5 font-mono text-[11px] font-bold text-pink-700 tabular">
                        {pendingCount}
                      </span>
                    ) : null}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

/**
 * Creator studio frame: 240px sticky left sidebar, 48px sticky breadcrumb
 * bar with session/wallet badges, and single-purpose main column on paper-2.
 */
export function StudioShell({
  activeTab,
  tabs = ALL_TABS,
  onTabChange,
  handle,
  creatorHref,
  pendingCount,
  session,
  wallet,
  children,
}: StudioShellProps) {
  const router = useRouter();
  const [mobileOpen, setMobileOpen] = useState(false);
  const { balance, loading: balanceLoading, failed: balanceFailed } = useUsdBalance(wallet);
  const username = session.user?.username;
  const chain = chainFor(getChainId());
  const displayHandle = handle || "creator";
  const initial = displayHandle.slice(0, 1).toUpperCase();
  const profileLink = creatorHref ?? (handle ? `/${handle}` : "/");

  /** Sign out, then leave the studio. `replace` so Back can't land on the dashboard again. */
  async function disconnect() {
    await session.logout();
    router.replace("/");
  }

  function selectTab(tab: StudioTab) {
    onTabChange(tab);
    setMobileOpen(false);
  }

  return (
    <div className="min-h-dvh bg-paper-2 md:grid md:grid-cols-[240px_minmax(0,1fr)]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-paper px-3 py-4 md:flex">
        <Link href="/" className="px-2 font-mono text-sm font-semibold tracking-[0.14em] text-ink">
          OKKOTS
        </Link>
        <p className="mt-1 px-2 font-mono text-[11px] text-muted-foreground">Creator studio</p>

        <div className="mt-6 flex-1 overflow-y-auto">
          <NavList activeTab={activeTab} tabs={tabs} pendingCount={pendingCount} onSelect={selectTab} />
        </div>

        {handle && (
        <div className="border-t border-line pt-3">
          <Link
            href={profileLink}
            className="flex items-center gap-2.5 rounded-md p-2 transition-colors hover:bg-paper-2"
          >
            <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-pink font-mono text-xs font-bold text-white">
              {initial}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-ink">@{displayHandle}</span>
              <span className="block font-mono text-[11px] text-muted-foreground">
                View creator page
              </span>
            </span>
          </Link>
        </div>
        )}
      </aside>

      <div className="min-w-0 bg-paper-2">
        <header className="sticky top-0 z-30 flex h-12 items-center gap-3 border-b border-line bg-paper/90 px-4 backdrop-blur-md md:px-6">
          <button
            type="button"
            className="inline-flex size-8 cursor-pointer items-center justify-center rounded-md text-ink hover:bg-paper-2 md:hidden"
            aria-label={mobileOpen ? "Close studio menu" : "Open studio menu"}
            aria-expanded={mobileOpen}
            onClick={() => setMobileOpen((open) => !open)}
          >
            {mobileOpen ? <X className="size-4" aria-hidden="true" /> : <Menu className="size-4" aria-hidden="true" />}
          </button>

          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm">
            <span className="text-muted-foreground">Studio</span>
            <span className="text-muted-foreground" aria-hidden="true">
              /
            </span>
            <span className="font-medium text-ink">{TAB_LABELS[activeTab]}</span>
          </nav>

          <div className="ml-auto flex items-center gap-2.5">
            {wallet && (
              <AccountDropdown
                address={wallet}
                name={username ? `@${username}` : undefined}
                balance={balance}
                loading={balanceLoading}
                showBalance={!balanceFailed}
                chain={chain}
                onDisconnect={session.mode === "privy" ? () => void disconnect() : undefined}
              />
            )}
            {session.mode === "privy" ? (
              session.authenticated ? (
                // With a wallet the dropdown's Disconnect signs out; keep a fallback while it's still being set up.
                wallet ? null : (
                  <button
                    type="button"
                    onClick={() => void disconnect()}
                    className="inline-flex h-8 cursor-pointer items-center rounded-md border border-line bg-paper px-3 font-mono text-xs text-ink transition-colors hover:bg-paper-2"
                  >
                    Sign out
                  </button>
                )
              ) : (
                <button
                  type="button"
                  disabled={!session.ready}
                  onClick={() => void session.login()}
                  className="inline-flex h-8 cursor-pointer items-center rounded-full bg-ink px-4 font-mono text-xs text-paper transition-colors hover:bg-pink disabled:opacity-50"
                >
                  Sign in
                </button>
              )
            ) : null}
          </div>
        </header>

        {mobileOpen && (
          <div className="border-b border-line bg-paper px-4 py-4 md:hidden">
            <NavList activeTab={activeTab} tabs={tabs} pendingCount={pendingCount} onSelect={selectTab} />
            {/* the sidebar's home and creator-page links are hidden below md */}
            <div className="mt-3 flex gap-2 border-t border-line pt-3 font-mono text-xs">
              <Link href="/" className="rounded-md px-2 py-1.5 text-ink hover:bg-paper-2">
                Home
              </Link>
              {handle && (
                <Link href={profileLink} className="rounded-md px-2 py-1.5 text-ink hover:bg-paper-2">
                  View creator page
                </Link>
              )}
            </div>
          </div>
        )}

        <main id="main" className="mx-auto w-full max-w-[1100px] p-4 md:p-6 lg:p-8">
          {children}
        </main>
      </div>
    </div>
  );
}
