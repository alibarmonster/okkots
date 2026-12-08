"use client";

import Link from "next/link";
import { Wordmark } from "@/components/brand/brand";
import { TakeoverNav } from "@/components/ui/takeover-nav/takeover-nav";
import type { NavItem } from "@/lib/nav/types";
import { useSession } from "@/lib/session";

const NAV_ITEMS: NavItem[] = [
  { label: "How it works", href: "#how" },
  { label: "Overlay", href: "#overlay" },
  { label: "Guarantees", href: "#guarantees" },
];

const BAR_ACTION_CLASS =
  "inline-flex h-10 cursor-pointer items-center rounded-full bg-pink px-4 text-[14px] font-bold text-white transition-[background-color,transform] duration-150 ease-out hover:bg-pink-700 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50";

/** Fixed glass takeover navigation bar wired to Privy session sign-in/out. */
export function SiteHeader() {
  const session = useSession();
  const username = session.user?.username;
  const accountLabel = username ? `@${username}` : "Account";

  const actions = session.authenticated ? (
    <div className="flex items-center gap-2">
      <Link
        href="/dashboard"
        className="hidden rounded-full bg-yellow px-3 py-2 font-mono text-[12px] font-medium text-ink transition-colors hover:bg-yellow-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-pink sm:inline-flex"
      >
        {accountLabel}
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
      brand={<Wordmark label="OKKOTS" />}
      nameHref="/"
      items={NAV_ITEMS}
      accent="#e0115f"
      ink="#fff3df"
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
            Email sign-in, no wallet needed
            <br />
            OBS browser overlay
          </>
        ),
        bottomLeft: "Gift a stock, not a tip",
        bottomRight: session.authenticated ? (
          <span>{username ? `@${username}` : "Signed in"}</span>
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
