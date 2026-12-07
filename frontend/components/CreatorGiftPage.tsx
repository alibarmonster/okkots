"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";

import { Eye } from "./brand/brand";

import GiftPaySection from "./GiftPaySection";
import TopGifters from "./TopGifters";
import { SiteHeader } from "./landing/site-header";
import type { Address } from "../lib/chain";
import { readWishlist } from "../lib/escrow";
import { lookupCreator, type CreatorProfile } from "../lib/names";
import { validateUsername } from "../lib/registry";

export interface CreatorGiftPageProps {
  handle: string;
}

type Lookup =
  | { state: "loading" }
  | { state: "error"; message: string }
  | { state: "missing" }
  | { state: "found"; profile: CreatorProfile; wishlist: Address | null };

/** Creator gift page (`/[username]`, e.g. `/alice`), read from the registry. */
export default function CreatorGiftPage({ handle }: CreatorGiftPageProps) {
  const [lookup, setLookup] = useState<Lookup>({ state: "loading" });

  useEffect(() => {
    let live = true;
    setLookup({ state: "loading" });
    (async (): Promise<Lookup> => {
      const profile = await lookupCreator(handle);
      if (!profile) return { state: "missing" };
      const wishlist = await readWishlist(profile.handleHash).catch(() => null);
      return { state: "found", profile, wishlist };
    })().then(
      (res) => {
        if (live) setLookup(res);
      },
      (e: unknown) => {
        if (live) setLookup({ state: "error", message: e instanceof Error ? e.message : String(e) });
      },
    );
    return () => {
      live = false;
    };
  }, [handle]);

  if (lookup.state === "loading") {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto flex min-h-[80vh] max-w-2xl flex-col justify-center px-5 pt-28 pb-16">
          <p role="status" className="font-mono text-[15px] text-text-secondary">
            Looking up @{handle}…
          </p>
        </main>
      </>
    );
  }

  if (lookup.state === "error") {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto flex min-h-[80vh] max-w-2xl flex-col justify-center px-5 pt-28 pb-16">
          <p role="alert" className="rounded-[20px] bg-pink-50 px-4 py-3 text-[15px] font-semibold text-loss">
            {lookup.message}
          </p>
        </main>
      </>
    );
  }

  if (lookup.state === "missing") {
    // an invalid or reserved name can never be registered: say why instead
    // of offering a create link that cannot succeed
    const { handle: valid, error: invalid } = validateUsername(handle);
    return (
      <>
        <SiteHeader />
        <main className="mx-auto flex min-h-[80vh] max-w-2xl flex-col justify-center gap-5 px-5 pt-28 pb-16">
          <span className="flex gap-2 text-[64px]" aria-hidden="true">
            <Eye size="0.9em" outlined />
            <Eye size="0.9em" outlined blinkDelay={90} />
          </span>
          <span className="w-fit -rotate-2 rounded-full bg-yellow px-4 py-1.5 font-mono text-sm font-medium text-ink">
            /{valid ?? handle}
          </span>
          <h1 className="display text-[clamp(2.5rem,6vw,4rem)] leading-[0.95] break-words text-ink">
            {valid ? `@${valid} is not registered on okkots` : "That username can't be registered"}
          </h1>
          <p className="text-[17px] leading-relaxed font-medium text-text-secondary">
            {valid ? (
              <>
                Usernames only work when registered on our platform. Register{" "}
                <span className="font-mono text-ink">/{valid}</span> in the creator dashboard to start
                receiving tokenized stocks.
              </>
            ) : (
              invalid
            )}
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            {valid && (
              <Link
                href="/dashboard"
                className="inline-flex h-12 items-center rounded-full bg-pink px-6 text-[15px] font-bold text-white transition-colors hover:bg-pink-700"
              >
                Create @{valid}
              </Link>
            )}
            <Link
              href="/"
              className="inline-flex h-12 items-center gap-2 rounded-full bg-card px-5 text-[15px] font-bold text-ink transition-colors hover:bg-yellow"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to home
            </Link>
          </div>
        </main>
      </>
    );
  }

  const { profile, wishlist } = lookup;
  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-3xl flex-col gap-4 px-3 pt-[5.5rem] pb-16 sm:px-4">
        <section className="relative overflow-hidden rounded-[40px] bg-pink p-7 text-white sm:p-10">
          <div className="relative z-10 flex max-w-[30rem] flex-col items-start">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-full bg-white px-3 py-1.5 font-mono text-xs font-medium text-pink-700">
                okkots.xyz/{profile.username}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-ink px-3 py-1.5 font-mono text-[11px] text-paper">
                <ShieldCheck className="size-3.5 text-yellow" aria-hidden="true" />
                Tokenized stocks on Base · Held in escrow
              </span>
            </div>
            <h1 className="display mt-6 text-[clamp(3rem,9vw,5.5rem)] leading-[0.88] break-words">
              {profile.displayName || profile.username}
            </h1>
            <p className="mt-2 font-mono text-[15px] text-white">@{profile.username}</p>
            <p className="mt-4 text-[16px] leading-relaxed font-semibold text-white">{profile.bio}</p>
          </div>
          <div aria-hidden="true" className="pointer-events-none absolute -right-12 -bottom-14 hidden size-64 items-center justify-center gap-2 rounded-full bg-yellow text-[88px] sm:flex">
            <Eye size="0.95em" blinkDelay={60} />
            <Eye size="0.95em" blinkDelay={140} />
          </div>
        </section>

        <section aria-label="Gift a tokenized stock" className="sr-rise">
          <GiftPaySection username={profile.username} wishlist={wishlist} />
        </section>

        <TopGifters handleHash={profile.handleHash} />
      </main>
    </>
  );
}
