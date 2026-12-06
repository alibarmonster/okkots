"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, Tv } from "lucide-react";

import { IconBadge } from "../brand/brand";

import { OKKOTS_PLATFORM } from "../../lib/registry";

export interface OverlayWidgetCardProps {
  handle?: string;
}

/** Saweria/SociaBuzz-style OBS Browser Source URL card for the creator's stream overlay. */
export function OverlayWidgetCard({ handle = "alice" }: OverlayWidgetCardProps) {
  const [copied, setCopied] = useState(false);
  const overlayPath = `/overlay/${OKKOTS_PLATFORM}/${handle}`;

  async function copyOverlayUrl() {
    const url =
      typeof window !== "undefined" ? `${window.location.origin}${overlayPath}` : overlayPath;
    try {
      await navigator.clipboard?.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard may be unavailable in test environments.
    }
  }

  return (
    <section className="sr-right flex flex-col justify-between rounded-[36px] bg-ink p-6 text-paper sm:p-8">
      <div>
        <div className="flex items-center justify-between gap-3">
          <IconBadge icon={Tv} tone="pink" size={48} />
          <span className="-rotate-2 rounded-full bg-lilac px-3 py-1.5 font-mono text-[12px] font-medium text-ink">
            1920×1080
          </span>
        </div>
        <p className="mt-5 font-mono text-[11px] font-medium tracking-[0.08em] text-on-ink-muted uppercase">
          OBS stream widget
        </p>
        <h3 className="display mt-1 text-[28px] leading-tight text-paper">
          Live stock alert overlay
        </h3>
        <p className="mt-1.5 text-[14.5px] font-medium text-on-ink-muted">
          Add this browser source in OBS, Streamlabs, or YouTube/Twitch/Kick scenes to display
          tokenized stock gifts live on stream.
        </p>

        <div className="mt-5 rounded-2xl bg-ink-2 px-4 py-3.5 font-mono text-[13px] break-all text-yellow">
          {overlayPath}
        </div>
      </div>

      <div className="mt-7 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void copyOverlayUrl()}
          className="inline-flex h-12 cursor-pointer items-center gap-2 rounded-full bg-yellow px-5 text-[14px] font-bold text-ink transition-colors hover:bg-yellow-200"
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
          {copied ? "Copied URL" : "Copy overlay URL"}
        </button>

        <Link
          href={overlayPath}
          className="inline-flex h-12 items-center rounded-full bg-card px-5 text-[14px] font-bold text-ink transition-colors hover:bg-pink hover:text-white"
        >
          Preview overlay
        </Link>
      </div>
    </section>
  );
}
