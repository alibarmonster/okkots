"use client";

import type { CSSProperties } from "react";
import { HandCoins, LockKeyhole, PartyPopper, type LucideIcon } from "lucide-react";

import { Eye, IconBadge, TONE, type Tone } from "@/components/brand/brand";
import { cn } from "@/lib/utils";

export interface ProcessStep {
  n: string;
  k: string;
  meta: string;
  body: string;
}

const LOOK: { tone: Tone; badge: Tone; icon: LucideIcon; tilt: string; spin: string }[] = [
  { tone: "pink", badge: "yellow", icon: HandCoins, tilt: "md:-rotate-2", spin: "-10deg" },
  { tone: "yellow", badge: "white", icon: LockKeyhole, tilt: "md:rotate-1 md:mt-8", spin: "9deg" },
  { tone: "lilac", badge: "pink", icon: PartyPopper, tilt: "md:-rotate-1", spin: "-7deg" },
];

/**
 * Three-step sequence as tall, tilted colour cards. On scroll each card flies up and
 * untwists into place, one after another (scroll-driven; static where unsupported).
 */
export function ProcessSteps({ steps }: { steps: ProcessStep[] }) {
  return (
    <ol className="grid gap-5 md:grid-cols-3 md:gap-6">
      {steps.map((step, i) => {
        const look = LOOK[i % LOOK.length];
        return (
          <li
            key={step.n}
            style={{ "--sr-rot": look.spin, "--sr-delay": `${i * 8}%` } as CSSProperties}
            className={cn(
              "sr-tilt relative flex min-h-[22rem] flex-col overflow-hidden rounded-[36px] p-7 sm:p-8",
              TONE[look.tone],
              look.tilt,
            )}
          >
            <div className="flex items-start justify-between gap-4">
              <span className="display text-[64px] leading-none tracking-[-0.06em] opacity-90">{step.n}</span>
              <span className="rounded-full bg-white/90 px-3 py-1.5 font-mono text-[11px] font-medium tracking-[0.04em] text-ink uppercase">
                {step.meta}
              </span>
            </div>
            <h3 className="display mt-auto pt-10 text-[clamp(2.5rem,4vw,3.5rem)]">{step.k}</h3>
            <p className="mt-3 max-w-xs text-[16px] leading-relaxed font-medium opacity-90">{step.body}</p>
            <div className="mt-6 flex items-center justify-between">
              <IconBadge icon={look.icon} tone={look.badge} size={56} />
              {i === steps.length - 1 ? (
                <span className="flex gap-1 text-[40px]">
                  <Eye size="0.9em" outlined blinkDelay={200} />
                  <Eye size="0.9em" outlined blinkDelay={260} />
                </span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
