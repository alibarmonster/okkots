"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";

import GiftForm from "./GiftForm";
import { SiteHeader } from "./landing/site-header";
import {
  FEATURED_STOCKS,
  OKKOTS_PLATFORM,
  getCreatorProfile,
  type CreatorProfile,
} from "../lib/registry";

export interface CreatorGiftPageProps {
  handle: string;
}

/** Platform-only creator gift page (`/[handle]`, e.g. `/alice`), Saweria/SociaBuzz style. */
export default function CreatorGiftPage({ handle }: CreatorGiftPageProps) {
  const [profile, setProfile] = useState<CreatorProfile | null>(() => getCreatorProfile(handle));

  useEffect(() => {
    setProfile(getCreatorProfile(handle));
  }, [handle]);

  if (!profile) {
    return (
      <>
        <SiteHeader />
        <main className="mx-auto flex min-h-[70vh] max-w-xl flex-col justify-center gap-5 px-5 pt-28 pb-16">
          <span className="w-fit rounded-full border border-line bg-paper-2 px-3 py-1 font-mono text-xs text-muted-foreground">
            /{handle}
          </span>
          <h1 className="text-3xl font-semibold tracking-[-0.03em] text-ink">
            @{handle} is not registered on okkots
          </h1>
          <p className="text-base leading-relaxed text-text-secondary">
            Usernames only work when registered on our platform. Register{" "}
            <span className="font-mono text-ink">/{handle}</span> in the creator dashboard to start
            receiving tokenized stocks.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/dashboard"
              className="inline-flex h-11 items-center rounded-full bg-ink px-6 text-sm font-medium text-paper transition-colors hover:bg-azure-600"
            >
              Claim this username
            </Link>
            <Link
              href="/"
              className="inline-flex h-11 items-center gap-2 rounded-full border border-line bg-paper px-5 text-sm font-medium text-ink transition-colors hover:border-ink"
            >
              <ArrowLeft className="size-4" aria-hidden="true" />
              Back to home
            </Link>
          </div>
        </main>
      </>
    );
  }

  return (
    <>
      <SiteHeader />
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-5 pt-24 pb-16 sm:px-8">
        <section className="rounded-2xl border border-line bg-paper p-6 shadow-xs">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full bg-azure-50 px-3 py-1 font-mono text-xs font-medium text-azure">
                  okkots.xyz/{profile.handle}
                </span>
                <span className="inline-flex items-center gap-1 rounded-full border border-line bg-paper-2 px-2.5 py-1 font-mono text-[11px] text-text-secondary">
                  <ShieldCheck className="size-3.5 text-azure" aria-hidden="true" />
                  Tokenized stocks on Base · Held in escrow
                </span>
              </div>
              <h1 className="mt-3 text-3xl font-semibold tracking-[-0.03em] text-ink">
                {profile.displayName}
              </h1>
              <p className="mt-1 font-mono text-sm text-muted-foreground">@{profile.handle}</p>
              <p className="mt-3 max-w-xl text-sm leading-relaxed text-text-secondary">
                {profile.bio}
              </p>
            </div>
          </div>
        </section>

        <section className="rounded-2xl border border-line bg-paper p-6 shadow-xs">
          <h2 className="mb-4 text-lg font-semibold tracking-[-0.02em] text-ink">
            Gift a tokenized stock
          </h2>
          <GiftForm
            platform={OKKOTS_PLATFORM}
            handle={profile.handle}
            presets={FEATURED_STOCKS}
            quickAmounts={profile.quickAmounts}
          />
        </section>
      </main>
    </>
  );
}
