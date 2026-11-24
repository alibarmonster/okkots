"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, Copy, Tv } from "lucide-react";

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
    <section className="flex flex-col justify-between rounded-2xl border border-line bg-paper p-6 shadow-xs">
      <div>
        <div className="flex items-center justify-between gap-3">
          <p className="font-mono text-[11px] tracking-[0.1em] text-muted-foreground uppercase">
            OBS stream widget
          </p>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-paper-2 px-2.5 py-1 font-mono text-[11px] text-text-secondary">
            <Tv className="size-3" aria-hidden="true" />
            1920×1080
          </span>
        </div>
        <h3 className="mt-2 text-lg font-semibold tracking-[-0.02em] text-ink">
          Live stock alert overlay
        </h3>
        <p className="mt-1 text-sm text-text-secondary">
          Add this browser source in OBS, Streamlabs, or YouTube/Twitch/Kick scenes to display
          tokenized stock gifts live on stream.
        </p>

        <div className="mt-4 rounded-xl border border-line bg-paper-2 px-3 py-2.5 font-mono text-xs break-all text-ink">
          {overlayPath}
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={() => void copyOverlayUrl()}
          className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-full border border-line bg-paper-2 px-4 font-mono text-xs text-ink transition-colors hover:border-ink"
        >
          {copied ? <Check className="size-3.5 text-gain" /> : <Copy className="size-3.5" />}
          {copied ? "Copied URL" : "Copy overlay URL"}
        </button>

        <Link
          href={overlayPath}
          className="inline-flex h-9 items-center rounded-full bg-ink px-4 font-mono text-xs text-paper transition-colors hover:bg-azure-600"
        >
          Preview overlay
        </Link>
      </div>
    </section>
  );
}
