"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Check, Copy, Tv } from "lucide-react";

import { IconBadge } from "../brand/brand";

import { OKKOTS_PLATFORM } from "../../lib/registry";

export interface OverlayWidgetCardProps {
  handle?: string;
  /** Full OBS setup instructions & 16:9 broadcast frame when rendered on the Overlay tab. */
  expanded?: boolean;
}

const OBS_STEPS = [
  "In OBS, add a new Browser source to your scene.",
  "Paste the overlay URL above.",
  "Set the width to 1920 and the height to 1080.",
  "Done. The page is transparent, so it sits cleanly over your stream.",
];

/** Studio OBS Browser Source URL card modelled after jagomoko's StudioOverlay. */
export function OverlayWidgetCard({ handle = "alice", expanded = false }: OverlayWidgetCardProps) {
  const [copied, setCopied] = useState(false);
  const [origin, setOrigin] = useState("");
  const overlayPath = `/overlay/${OKKOTS_PLATFORM}/${handle}`;

  useEffect(() => {
    if (typeof window !== "undefined") setOrigin(window.location.origin);
  }, []);

  const displayUrl = origin ? `${origin}${overlayPath}` : overlayPath;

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
          Live portfolio totals, 6-second gift alerts, and top-3 gifters. Works in OBS, Streamlabs,
          or any browser source.
        </p>

        <div className="mt-5 flex gap-2">
          <input
            aria-label="Your overlay URL"
            readOnly
            value={displayUrl}
            onFocus={(e) => e.currentTarget.select()}
            className="h-12 min-w-0 flex-1 rounded-2xl bg-ink-2 px-4 font-mono text-[13px] text-yellow focus:outline-2 focus:outline-yellow"
          />
          <button
            type="button"
            onClick={() => void copyOverlayUrl()}
            className="inline-flex h-12 shrink-0 cursor-pointer items-center gap-2 rounded-full bg-yellow px-5 text-[14px] font-bold text-ink transition-colors hover:bg-yellow-200"
          >
            {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
            {copied ? "Copied URL" : "Copy overlay URL"}
          </button>
        </div>
      </div>

      <div className="mt-7 flex flex-wrap items-center gap-3">
        <Link
          href={overlayPath}
          className="inline-flex h-12 items-center rounded-full bg-card px-5 text-[14px] font-bold text-ink transition-colors hover:bg-pink hover:text-white"
        >
          Preview overlay
        </Link>
      </div>

      {expanded && (
        <div className="mt-6 space-y-6 border-t-2 border-dashed border-white/15 pt-6">
          <div>
            <p className="mb-2 text-sm font-semibold text-paper">Sample 16:9 stage preview</p>
            <div className="relative aspect-video overflow-hidden rounded-2xl bg-gradient-to-br from-ink-2 to-ink-deep p-5 text-paper">
              <span className="inline-flex items-center rounded bg-white/10 px-2 py-0.5 font-mono text-[11px] text-white/80">
                Sample overlay · @{handle}
              </span>
              <div className="absolute right-5 bottom-5 left-5 flex flex-wrap items-end justify-between gap-4">
                <div className="rounded-2xl border border-white/15 bg-black/65 px-4 py-3 backdrop-blur-sm">
                  <p className="font-mono text-[10px] tracking-[0.08em] text-white/60 uppercase">
                    Live portfolio · deposit cost basis
                  </p>
                  <p className="mt-1 font-mono text-xl font-semibold text-white tabular">$250.00</p>
                </div>
                <div className="rounded-2xl border border-pink/50 bg-pink/25 px-4 py-3 backdrop-blur-sm">
                  <p className="font-mono text-[10px] tracking-[0.08em] text-white/80 uppercase">
                    New gift · #diamond hands
                  </p>
                  <p className="mt-1 text-sm font-medium text-white">0x7099…79C8 sent $25.00</p>
                </div>
              </div>
            </div>
          </div>

          <div>
            <h4 className="mb-3 text-sm font-semibold text-paper">Add it to OBS</h4>
            <ol className="space-y-2">
              {OBS_STEPS.map((step, i) => (
                <li key={step} className="flex items-start gap-3 text-sm text-on-ink-muted">
                  <span className="mt-0.5 inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-yellow font-mono text-[11px] font-bold text-ink tabular">
                    {i + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>
        </div>
      )}
    </section>
  );
}
