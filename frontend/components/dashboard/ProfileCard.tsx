"use client";

import { useEffect, useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink, UserRound } from "lucide-react";

import { IconBadge } from "../brand/brand";
import { getChainId, getNamesAddress } from "../../lib/chain";
import { lookupCreator, namesDomain, readNamesNonce, setProfileTypedData } from "../../lib/names";
import { validateProfile } from "../../lib/registry";
import type { Session } from "../../lib/session";

const DEADLINE_SECONDS = 600;
const INPUT =
  "h-12 rounded-2xl border-2 border-ink bg-card px-4 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none";

export interface ProfileCardProps {
  session: Session;
  username: string;
}

/** Edit the registered profile (gasless SetProfile signature) and share the gift link. */
export function ProfileCard({ session, username }: ProfileCardProps) {
  const [displayName, setDisplayName] = useState("");
  const [bio, setBio] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  // Save stays disabled until the current profile is loaded, so a blank
  // form can never overwrite the on-chain display name.
  useEffect(() => {
    let live = true;
    setLoaded(false);
    setLoadError(false);
    lookupCreator(username)
      .then((creator) => {
        if (!live) return;
        if (!creator) {
          setLoadError(true);
          return;
        }
        setDisplayName(creator.displayName);
        setBio(creator.bio);
        setLoaded(true);
      })
      .catch(() => {
        if (live) setLoadError(true);
      });
    return () => {
      live = false;
    };
  }, [username, attempt]);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const wallet = session.user?.wallet;
    if (!wallet || busy || !loaded) return;
    setError(undefined);
    setSaved(false);
    const problem = validateProfile({ displayName, bio });
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const nonce = await readNamesNonce(wallet);
      const deadline = BigInt(Math.floor(Date.now() / 1000) + DEADLINE_SECONDS);
      const signature = await session.signTypedData(
        setProfileTypedData(
          { name: username, displayName, bio, nonce, deadline },
          namesDomain(getNamesAddress(), getChainId()),
        ),
      );
      const token = await session.getAccessToken();
      const res = await fetch("/api/profile", {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${token ?? ""}` },
        body: JSON.stringify({ displayName, bio, deadline: String(deadline), signature }),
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

  async function copyGiftLink() {
    const url = typeof window !== "undefined" ? `${window.location.origin}/${username}` : `/${username}`;
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in test environments.
    }
  }

  return (
    <section className="sr-rise rounded-[36px] bg-card p-6 sm:p-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex min-w-0 flex-1 gap-4">
          <IconBadge icon={UserRound} tone="pink" size={52} />
          <div className="min-w-0">
            <h2 className="display text-[28px] leading-tight text-ink">Your profile</h2>
            <p className="mt-1.5 text-[14.5px] font-medium text-text-secondary">
              What fans see at <span className="font-mono text-ink">/{username}</span>.
            </p>
          </div>
        </div>
        <span className="inline-flex -rotate-2 items-center rounded-full bg-yellow px-4 py-2 font-mono text-sm font-medium text-ink">
          /@{username}
        </span>
      </div>

      {session.authenticated && session.user === null ? (
        <p className="mt-6 text-[14.5px] font-semibold text-text-secondary">Setting up your account…</p>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="mt-7 grid gap-4 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="profile-display-name" className="text-[13px] font-bold text-ink">
              Display name
            </label>
            <input id="profile-display-name" type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} className={INPUT} />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="profile-bio" className="text-[13px] font-bold text-ink">
              Bio
            </label>
            <input id="profile-bio" type="text" value={bio} onChange={(e) => setBio(e.target.value)} className={INPUT} />
          </div>

          {loadError && (
            <div role="alert" className="flex w-fit items-center gap-3 rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss sm:col-span-2">
              Could not load your profile.
              <button type="button" onClick={() => setAttempt((n) => n + 1)} className="cursor-pointer underline">
                Retry
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="w-fit rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss sm:col-span-2">
              {error}
            </p>
          )}
          {saved && <p className="text-sm font-semibold text-gain sm:col-span-2">Profile saved</p>}

          <div className="flex flex-wrap items-center gap-2.5 sm:col-span-2">
            <button
              type="submit"
              disabled={busy || !loaded}
              className="inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97] disabled:opacity-60"
            >
              {busy ? "Saving…" : "Save profile"}
            </button>
            <button
              type="button"
              onClick={() => void copyGiftLink()}
              className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-5 text-[14px] font-bold text-ink transition-colors hover:bg-yellow"
            >
              {copied ? <Check className="size-4 text-gain" /> : <Copy className="size-4" />}
              {copied ? "Copied link" : "Copy gift link"}
            </button>
            <Link
              href={`/${username}`}
              className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-5 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
            >
              Open gift page
              <ExternalLink className="size-4" aria-hidden="true" />
            </Link>
          </div>
        </form>
      )}
    </section>
  );
}
