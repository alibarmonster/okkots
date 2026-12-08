"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Gift } from "lucide-react";
import { zeroAddress } from "viem";

import { IconBadge } from "../brand/brand";
import { readWishlist } from "../../lib/escrow";
import { getFeaturedStocks } from "../../lib/registry";
import { handleHash } from "../../lib/voucher";
import type { Session } from "../../lib/session";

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
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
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
        setToken(match?.address ?? orphan ?? zeroAddress);
        setDirty(false);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setLoadError(true);
      });
    return () => {
      live = false;
    };
  }, [username, attempt, stocks]);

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
            <label htmlFor="wishlist-stock" className="text-[13px] font-bold text-ink">
              Stock you&apos;d like
            </label>
            <select
              id="wishlist-stock"
              value={token}
              onChange={(e) => {
                setToken(e.target.value);
                setDirty(true);
                setSaved(false);
              }}
              className="h-12 rounded-2xl border-2 border-ink bg-card px-4 text-[15px] font-semibold text-ink focus:border-pink focus:outline-none"
            >
              <option value={zeroAddress}>No preference</option>
              {unlisted && (
                <option value={unlisted}>
                  Current: {unlisted.slice(0, 6)}…{unlisted.slice(-4)} (no longer offered)
                </option>
              )}
              {stocks.map((s) => (
                <option key={s.address} value={s.address}>
                  {s.symbol} · {s.name}
                </option>
              ))}
            </select>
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
