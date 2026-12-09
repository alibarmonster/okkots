"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Gift } from "lucide-react";
import { zeroAddress } from "viem";

import { IconBadge } from "../brand/brand";
import { readWishlist } from "../../lib/escrow";
import { getFeaturedStocks, stockLogo } from "../../lib/registry";
import { TokenIcon } from "../../lib/web3/icons";
import { PickMenu, type PickOption } from "../ui/pick-menu/pick-menu";
import { handleHash } from "../../lib/voucher";
import type { Session } from "../../lib/session";

/** Token logo on a white disc, matching the gift widget's stock picker. */
function Disc({ symbol, logo, size = 40 }: { symbol: string; logo?: string; size?: number }) {
  return (
    <span className="grid shrink-0 place-items-center rounded-full bg-white ring-2 ring-ink" style={{ width: size, height: size }}>
      <TokenIcon token={{ symbol, iconUrl: logo }} size={Math.round(size * 0.56)} />
    </span>
  );
}

/** Lets the creator choose which stock gifts to their username are denominated in. */
export function WishlistCard({ session }: { session: Session }) {
  const stocks = getFeaturedStocks();
  const [token, setToken] = useState<string>(zeroAddress);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [loaded, setLoaded] = useState(false);
  // A stored token the featured list no longer offers; kept as an option so
  // the form shows the truth and an untouched form never sends anything.
  const [unlisted, setUnlisted] = useState<string>();
  const [loadedToken, setLoadedToken] = useState<string>(zeroAddress);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const dirty = token.toLowerCase() !== loadedToken.toLowerCase();
  const username = session.user?.username;

  // Preselect the current choice; Save stays disabled until it is known so
  // saving unchanged never clears an existing wishlist.
  useEffect(() => {
    if (!username) return;
    let live = true;
    setLoaded(false);
    setLoadError(false);
    readWishlist(handleHash("okkots", username))
      .then((current) => {
        if (!live) return;
        // readWishlist returns a checksummed address; match the option value
        // case-insensitively so the current choice shows as selected.
        const match = stocks.find((st) => st.address.toLowerCase() === current?.toLowerCase());
        const orphan = !match && current && current.toLowerCase() !== zeroAddress ? current : undefined;
        setUnlisted(orphan);
        const initial = match?.address ?? orphan ?? zeroAddress;
        setToken(initial);
        setLoadedToken(initial);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setLoadError(true);
      });
    return () => {
      live = false;
    };
  }, [username, attempt, stocks]);

  const options: PickOption[] = [
    {
      value: zeroAddress,
      label: "No preference",
      description: "Fans choose the stock",
      icon: <Disc symbol="Any" size={40} />,
      art: <Disc symbol="Any" size={36} />,
    },
    ...(unlisted
      ? [
          {
            value: unlisted,
            label: `Current: ${unlisted.slice(0, 6)}…${unlisted.slice(-4)} (no longer offered)`,
            icon: <Disc symbol="?" size={40} />,
            art: <Disc symbol="?" size={36} />,
          },
        ]
      : []),
    ...stocks.map((s) => ({
      value: s.address,
      label: s.symbol,
      description: s.name,
      icon: <Disc symbol={s.symbol} logo={stockLogo(s.symbol)} size={40} />,
      art: <Disc symbol={s.symbol} logo={stockLogo(s.symbol)} size={36} />,
    })),
  ];

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !loaded || !dirty) return;
    setBusy(true);
    setError(undefined);
    setSaved(false);
    try {
      const access = await session.getAccessToken();
      const res = await fetch("/api/wishlist", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${access ?? ""}` },
        body: JSON.stringify({ token }),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (res.status !== 200) {
        setError(body.error ?? `could not save: HTTP ${res.status}`);
        return;
      }
      setSaved(true);
      setLoadedToken(token);
      if (unlisted && token.toLowerCase() !== unlisted.toLowerCase()) setUnlisted(undefined);
    } catch (err) {
      setError(err instanceof Error ? err.message : "could not save");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="sr-rise rounded-[36px] bg-card p-6 sm:p-8">
      <div className="flex gap-4">
        <IconBadge icon={Gift} tone="lilac" size={52} />
        <div className="min-w-0">
          <h2 className="display text-[28px] leading-tight text-ink">Your wishlist</h2>
          <p className="mt-1.5 max-w-xl text-[14.5px] font-medium text-text-secondary">
            Choose the stock fans gift you by default.
          </p>
        </div>
      </div>

      {session.authenticated && session.user === null ? (
        <p className="mt-6 text-[14.5px] font-semibold text-text-secondary">Setting up your account…</p>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-6 flex flex-wrap items-end gap-3">
          <div className="flex flex-col gap-1.5">
            <PickMenu
              label="Stock you'd like"
              value={token}
              options={options}
              onValueChange={(next) => {
                setToken(next);
                setSaved(false);
              }}
              className="min-w-64"
            />
          </div>
          <button
            type="submit"
            disabled={busy || !loaded || !dirty}
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-60"
          >
            Save wishlist
          </button>
          {loadError && (
            <div role="alert" className="flex w-fit items-center gap-3 rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss">
              Could not load your wishlist.
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="cursor-pointer underline">
                Retry
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="w-fit rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss">
              {error}
            </p>
          )}
          {saved && <p className="text-sm font-semibold text-gain">Wishlist saved</p>}
        </form>
      )}
    </section>
  );
}
