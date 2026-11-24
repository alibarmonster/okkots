"use client";

import Link from "next/link";
import { TakeoverNav } from "@/components/ui/takeover-nav/takeover-nav";
import type { NavItem } from "@/lib/nav/types";
import { useSession } from "@/lib/session";

const NAV_ITEMS: NavItem[] = [
  { label: "How it works", href: "#how" },
  { label: "Overlay", href: "#overlay" },
  { label: "Guarantees", href: "#guarantees" },
  { label: "Dashboard", href: "/dashboard" },
];

const BAR_ACTION_CLASS =
  "inline-flex h-8 cursor-pointer items-center rounded-full border border-white/25 bg-white/10 px-3.5 font-mono text-[12px] tracking-[0.08em] uppercase text-white transition-colors hover:bg-white/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70 disabled:cursor-not-allowed disabled:opacity-50";

/** Fixed glass takeover navigation bar wired to Privy session sign-in/out. */
export function SiteHeader() {
  const session = useSession();

  const actions = session.user ? (
    <div className="flex items-center gap-2">
      <Link
        href="/dashboard"
        className="rounded-sm font-mono text-[12px] tracking-[0.08em] text-white/90 uppercase transition-colors hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/70"
      >
        @{session.user.handle}
      </Link>
      <button type="button" onClick={() => void session.logout()} className={BAR_ACTION_CLASS}>
        Sign out
      </button>
    </div>
  ) : (
    <button
      type="button"
      disabled={!session.ready}
      onClick={() => void session.login()}
      className={BAR_ACTION_CLASS}
    >
      Sign in
    </button>
  );

  return (
    <TakeoverNav
      name="OKKOTS"
      nameHref="/"
      items={NAV_ITEMS}
      accent="#0052ff"
      ink="#fafbfd"
      className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-6 lg:px-8"
      actions={actions}
      corners={{
        topLeft: (
          <>
            Tokenized stocks on Base
            <br />
            Held in escrow until claimed
          </>
        ),
        topRight: (
          <>
            Twitch &amp; X social claim
            <br />
            OBS browser overlay
          </>
        ),
        bottomLeft: "Gift a stock, not a tip",
        bottomRight: session.user ? (
          <span>
            @{session.user.handle} · {session.user.platform}
          </span>
        ) : (
          <button
            type="button"
            disabled={!session.ready}
            onClick={() => void session.login()}
            className="cursor-pointer underline decoration-current underline-offset-4 outline-none focus-visible:ring-2 focus-visible:ring-current disabled:cursor-not-allowed disabled:opacity-50"
          >
            Sign in
          </button>
        ),
      }}
    />
  );
}
