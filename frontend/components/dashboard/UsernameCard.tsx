"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { AtSign, Check, Copy, ExternalLink } from "lucide-react";

import { IconBadge } from "../brand/brand";

import {
  getCreatorProfile,
  registerUsername,
  type CreatorProfile,
} from "../../lib/registry";

export interface UsernameCardProps {
  currentHandle?: string;
  ownerId?: string;
  onRegistered: (profile: CreatorProfile) => void;
}

/** Studio profile settings card for claiming and editing the creator's `/[handle]` gift link. */
export function UsernameCard({ currentHandle, ownerId, onRegistered }: UsernameCardProps) {
  const initialProfile = currentHandle ? getCreatorProfile(currentHandle) : null;
  const [handleInput, setHandleInput] = useState(initialProfile?.handle ?? currentHandle ?? "");
  const [displayName, setDisplayName] = useState(initialProfile?.displayName ?? "");
  const [bio, setBio] = useState(initialProfile?.bio ?? "");
  const [registered, setRegistered] = useState<CreatorProfile | null>(initialProfile);
  const [error, setError] = useState<string>();
  const [copied, setCopied] = useState(false);

  const activeProfile = registered ?? (currentHandle ? getCreatorProfile(currentHandle) : null);

  function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(undefined);
    const res = registerUsername({
      handle: handleInput,
      displayName,
      bio,
      ownerId,
    });
    if (res.error || !res.profile) {
      setError(res.error ?? "Unable to register username.");
      return;
    }
    setRegistered(res.profile);
    setHandleInput(res.profile.handle);
    setDisplayName(res.profile.displayName);
    setBio(res.profile.bio);
    onRegistered(res.profile);
  }

  async function copyGiftLink() {
    if (!activeProfile) return;
    const url =
      typeof window !== "undefined"
        ? `${window.location.origin}/${activeProfile.handle}`
        : `/${activeProfile.handle}`;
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
          <IconBadge icon={AtSign} tone="pink" size={52} />
          <div className="min-w-0">
          <p className="font-mono text-[11px] font-medium tracking-[0.08em] text-muted-foreground uppercase">
            Platform creator page
          </p>
          <h2 className="display mt-1 text-[28px] leading-tight text-ink">
            Your okkots username
          </h2>
          <p className="mt-1.5 max-w-xl text-[14.5px] font-medium text-text-secondary">
            Register an okkots link like <span className="font-mono text-ink">/alice</span> so
            viewers can send tokenized stocks straight to your handle.
          </p>
          </div>
        </div>

        {activeProfile && (
          <span className="inline-flex -rotate-2 items-center rounded-full bg-yellow px-4 py-2 font-mono text-sm font-medium text-ink">
            /@{activeProfile.handle}
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-7 grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="okkots-username" className="text-[13px] font-bold text-ink">
            Username
          </label>
          <div className="flex h-12 items-center rounded-2xl border-2 border-ink bg-card px-4 focus-within:border-pink">
            <span className="font-mono text-sm text-muted-foreground select-none">
              okkots.xyz/
            </span>
            <input
              id="okkots-username"
              type="text"
              value={handleInput}
              onChange={(e) => {
                setHandleInput(e.target.value);
                if (error) setError(undefined);
              }}
              placeholder="alice"
              autoComplete="off"
              spellCheck={false}
              className="w-full bg-transparent pl-1 font-mono text-[15px] font-medium text-ink placeholder:text-ink/35 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="okkots-display-name" className="text-[13px] font-bold text-ink">
            Display name
          </label>
          <input
            id="okkots-display-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Alice"
            className="h-12 rounded-2xl border-2 border-ink bg-card px-4 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="okkots-bio" className="text-[13px] font-bold text-ink">
            Creator bio
          </label>
          <input
            id="okkots-bio"
            type="text"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Gift a slice of a tokenized stock on stream."
            className="h-12 rounded-2xl border-2 border-ink bg-card px-4 text-[15px] font-semibold text-ink placeholder:font-medium placeholder:text-ink/35 focus:border-pink focus:outline-none"
          />
        </div>

        {error && (
          <p role="alert" className="w-fit rounded-full bg-pink-50 px-3 py-1.5 text-sm font-semibold text-loss sm:col-span-2">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2.5 sm:col-span-2">
          <button
            type="submit"
            className="inline-flex h-12 cursor-pointer items-center justify-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-[background-color,transform] duration-150 hover:bg-pink-700 active:scale-[0.97]"
          >
            {activeProfile ? "Save profile" : "Register username"}
          </button>

          {activeProfile && (
            <>
              <button
                type="button"
                onClick={() => void copyGiftLink()}
                className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-full bg-paper-2 px-5 text-[14px] font-bold text-ink transition-colors hover:bg-yellow"
              >
                {copied ? <Check className="size-4 text-gain" /> : <Copy className="size-4" />}
                {copied ? "Copied link" : "Copy gift link"}
              </button>

              <Link
                href={`/${activeProfile.handle}`}
                className="inline-flex h-12 items-center gap-2 rounded-full bg-ink px-5 text-[14px] font-bold text-paper transition-colors hover:bg-pink"
              >
                Open gift page
                <ExternalLink className="size-4" aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
      </form>
    </section>
  );
}
