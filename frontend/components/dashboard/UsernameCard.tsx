"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { Check, Copy, ExternalLink } from "lucide-react";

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

/** Saweria/SociaBuzz-style okkots username registration & profile card. */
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
    <section className="rounded-2xl border border-line bg-paper p-6 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">
            Platform creator page
          </p>
          <h2 className="mt-1 text-xl font-semibold tracking-[-0.02em] text-ink">
            Your okkots username
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            Register an okkots-only link like <span className="font-mono text-ink">/alice</span>.
            Viewers can only send tokenized stocks to registered usernames on our platform.
          </p>
        </div>

        {activeProfile && (
          <span className="inline-flex items-center rounded-full border border-azure/25 bg-azure-50 px-3 py-1 font-mono text-xs font-medium text-azure">
            /@{activeProfile.handle}
          </span>
        )}
      </div>

      <form onSubmit={handleSubmit} className="mt-5 grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="okkots-username" className="text-xs font-medium text-text-secondary">
            Username
          </label>
          <div className="flex h-11 items-center rounded-xl border border-input bg-paper px-3 focus-within:border-ink">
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
              className="w-full bg-transparent pl-1 font-mono text-sm text-ink placeholder:text-ink/30 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="okkots-display-name" className="text-xs font-medium text-text-secondary">
            Display name
          </label>
          <input
            id="okkots-display-name"
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Alice"
            className="h-11 rounded-xl border border-input bg-paper px-3 text-sm text-ink placeholder:text-ink/30 focus:border-ink focus:outline-none"
          />
        </div>

        <div className="flex flex-col gap-1.5 sm:col-span-2">
          <label htmlFor="okkots-bio" className="text-xs font-medium text-text-secondary">
            Creator bio
          </label>
          <input
            id="okkots-bio"
            type="text"
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder="Gift a slice of a tokenized stock on stream."
            className="h-11 rounded-xl border border-input bg-paper px-3 text-sm text-ink placeholder:text-ink/30 focus:border-ink focus:outline-none"
          />
        </div>

        {error && (
          <p role="alert" className="text-sm font-medium text-loss sm:col-span-2">
            {error}
          </p>
        )}

        <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
          <button
            type="submit"
            className="inline-flex h-10 cursor-pointer items-center justify-center rounded-full bg-ink px-5 text-sm font-medium text-paper transition-colors hover:bg-azure-600"
          >
            {activeProfile ? "Save profile" : "Register username"}
          </button>

          {activeProfile && (
            <>
              <button
                type="button"
                onClick={() => void copyGiftLink()}
                className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-full border border-line bg-paper-2 px-4 font-mono text-xs text-ink transition-colors hover:border-ink"
              >
                {copied ? <Check className="size-3.5 text-gain" /> : <Copy className="size-3.5" />}
                {copied ? "Copied link" : "Copy gift link"}
              </button>

              <Link
                href={`/${activeProfile.handle}`}
                className="inline-flex h-10 items-center gap-2 rounded-full border border-azure/30 bg-azure-50 px-4 font-mono text-xs font-medium text-azure transition-colors hover:bg-azure hover:text-paper"
              >
                Open gift page
                <ExternalLink className="size-3.5" aria-hidden="true" />
              </Link>
            </>
          )}
        </div>
      </form>
    </section>
  );
}
